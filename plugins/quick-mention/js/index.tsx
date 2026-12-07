import { plugin } from '@revenge-mod/plugins'
import { getModules } from '@revenge-mod/modules/finders'
import { withName, withProps } from '@revenge-mod/modules/finders/filters'
import { afterJSX } from '@revenge-mod/react/jsx-runtime'
import { React } from '@revenge-mod/react'
import { Design } from '@revenge-mod/discord/design'
import { View, Pressable, Text, TextInput } from 'react-native'

interface Settings {
    enabled: boolean
    showFloatingControls: boolean
    focusComposerAfterJump: boolean
    wrapAround: boolean
}

type AnyRecord = Record<string, any>

const DEFAULTS: Settings = {
    enabled: true,
    showFloatingControls: true,
    focusComposerAfterJump: true,
    wrapAround: true,
}

let runtimeSettings: Settings = { ...DEFAULTS }
let messageStore: AnyRecord | undefined
let messageActions: AnyRecord | undefined
let userStore: AnyRecord | undefined
let channelStore: AnyRecord | undefined
let composer: any
let cursorMessageId: string | undefined

function assignRef(ref: any, value: any) {
    if (typeof ref === 'function') ref(value)
    else if (ref && typeof ref === 'object') ref.current = value
}

function asArray(collection: any): AnyRecord[] {
    if (!collection) return []
    if (Array.isArray(collection)) return collection
    if (typeof collection.toArray === 'function') return collection.toArray()
    if (Array.isArray(collection._array)) return collection._array
    if (Array.isArray(collection._list)) return collection._list
    try { return Array.from(collection) as AnyRecord[] } catch { return [] }
}

function currentChannelId(): string | undefined {
    try {
        return channelStore?.getChannelId?.() ?? channelStore?.getLastSelectedChannelId?.()
    } catch { return undefined }
}

function currentUserId(): string | undefined {
    try { return userStore?.getCurrentUser?.()?.id } catch { return undefined }
}

function messageMentionsUser(message: AnyRecord, userId: string): boolean {
    if (!message || message.author?.id === userId) return false
    const mentions = message.mentions ?? message.mention_ids ?? []
    const found = Array.isArray(mentions) && mentions.some((mention: any) =>
        String(typeof mention === 'string' ? mention : mention?.id ?? mention?.userId ?? '') === userId,
    )
    return Boolean(found || message.mentionEveryone)
}

function compareSnowflakes(a: AnyRecord, b: AnyRecord): number {
    try {
        const aa = BigInt(String(a.id))
        const bb = BigInt(String(b.id))
        return aa < bb ? -1 : aa > bb ? 1 : 0
    } catch {
        return String(a.id).localeCompare(String(b.id))
    }
}

function jumpToMention(direction: 'next' | 'previous', logger: AnyRecord) {
    if (!runtimeSettings.enabled) return
    const channelId = currentChannelId()
    const userId = currentUserId()
    if (!channelId || !userId || !messageStore?.getMessages || !messageActions?.jumpToMessage) {
        logger.warn('Quick Mention: Discord message/channel modules are not ready on this build.')
        return
    }

    let messages: AnyRecord[]
    try {
        messages = asArray(messageStore.getMessages(channelId)).filter(Boolean).sort(compareSnowflakes)
    } catch (error) {
        logger.error(`Quick Mention: unable to read cached messages: ${String(error)}`)
        return
    }

    const mentions = messages.filter(message => messageMentionsUser(message, userId))
    if (!mentions.length) {
        logger.warn('Quick Mention: no matching mentions are currently in the loaded message cache.')
        return
    }

    let index = cursorMessageId ? mentions.findIndex(message => String(message.id) === cursorMessageId) : -1
    if (direction === 'next') {
        index = index < 0 ? mentions.length - 1 : index + 1
        if (index >= mentions.length) index = runtimeSettings.wrapAround ? 0 : mentions.length - 1
    } else {
        index = index < 0 ? 0 : index - 1
        if (index < 0) index = runtimeSettings.wrapAround ? mentions.length - 1 : 0
    }

    const target = mentions[index]
    if (!target?.id) return
    cursorMessageId = String(target.id)
    try {
        messageActions.jumpToMessage(channelId, cursorMessageId, true)
        if (runtimeSettings.focusComposerAfterJump) {
            // The composer ref is captured from the message input when its JSX is created.
            // A short defer lets Discord complete the scroll before requesting focus.
            setTimeout(() => {
                try { composer?.focus?.() } catch (error) {
                    logger.warn(`Quick Mention: composer focus was unavailable: ${String(error)}`)
                }
            }, 120)
        }
    } catch (error) {
        logger.error(`Quick Mention: jump failed: ${String(error)}`)
    }
}

function makeControl(label: string, accessibilityLabel: string, onPress: () => void) {
    return React.createElement(
        Pressable,
        {
            onPress,
            accessibilityRole: 'button',
            accessibilityLabel,
            hitSlop: 8,
            style: {
                width: 44,
                height: 44,
                borderRadius: 22,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#5865F2',
                marginVertical: 4,
                elevation: 8,
            },
        },
        React.createElement(Text, { style: { color: '#FFFFFF', fontSize: 22, fontWeight: '700' } }, label),
    )
}

export default plugin<{ jsonStorage: Settings }>({
    jsonStorage: { load: true, default: DEFAULTS },

    start({ cleanup, jsonStorage, logger }) {
        runtimeSettings = { ...DEFAULTS, ...(jsonStorage.cache ?? {}) }
        logger.log('Quick Mention started; resolving Discord modules.')

        cleanup(
            getModules(withProps('getMessages'), exports => {
                if (typeof exports?.getMessages === 'function') messageStore = exports
            }, { max: 1 }),
            getModules(withProps('jumpToMessage'), exports => {
                if (typeof exports?.jumpToMessage === 'function') messageActions = exports
            }, { max: 1 }),
            getModules(withProps('getCurrentUser'), exports => {
                if (typeof exports?.getCurrentUser === 'function') userStore = exports
            }, { max: 1 }),
            getModules(withProps('getChannelId'), exports => {
                if (typeof exports?.getChannelId === 'function') channelStore = exports
            }, { max: 1 }),
            getModules(withName('Messages'), Messages => {
                cleanup(afterJSX(Messages, element => {
                    if (!runtimeSettings.enabled || !runtimeSettings.showFloatingControls) return element
                    return React.createElement(
                        View,
                        { style: { flex: 1 } },
                        element,
                        React.createElement(
                            View,
                            {
                                pointerEvents: 'box-none',
                                style: {
                                    position: 'absolute',
                                    right: 12,
                                    bottom: 92,
                                    zIndex: 9999,
                                    elevation: 16,
                                    alignItems: 'center',
                                },
                            },
                            makeControl('↑', 'Previous mention', () => jumpToMention('previous', logger)),
                            makeControl('↓', 'Next mention', () => jumpToMention('next', logger)),
                        ),
                    )
                }))
            }, { max: 1 }),
            afterJSX(TextInput, element => {
                const placeholder = String(element.props?.placeholder ?? '')
                if (!/message/i.test(placeholder)) return element
                const originalRef = (element as any).ref ?? element.props?.ref
                return React.cloneElement(element, {
                    ref: (value: any) => {
                        composer = value
                        assignRef(originalRef, value)
                    },
                })
            }),
        )
    },

    SettingsComponent({ api }) {
        const settings = api.jsonStorage.use() ?? DEFAULTS
        const save = (patch: Partial<Settings>) => api.jsonStorage.set({ ...settings, ...patch })
        const { TableRowGroup, TableSwitchRow } = Design
        return React.createElement(
            View,
            { style: { padding: 12 } },
            React.createElement(
                TableRowGroup,
                { title: 'Quick Mention' },
                React.createElement(TableSwitchRow, {
                    label: 'Enable plugin', value: settings.enabled,
                    onValueChange: (value: boolean) => {
                        runtimeSettings = { ...runtimeSettings, enabled: value }
                        save({ enabled: value })
                    },
                }),
                React.createElement(TableSwitchRow, {
                    label: 'Show floating controls', value: settings.showFloatingControls,
                    onValueChange: (value: boolean) => {
                        runtimeSettings = { ...runtimeSettings, showFloatingControls: value }
                        save({ showFloatingControls: value })
                    },
                }),
                React.createElement(TableSwitchRow, {
                    label: 'Focus chatbox after jumping', value: settings.focusComposerAfterJump,
                    onValueChange: (value: boolean) => {
                        runtimeSettings = { ...runtimeSettings, focusComposerAfterJump: value }
                        save({ focusComposerAfterJump: value })
                    },
                }),
                React.createElement(TableSwitchRow, {
                    label: 'Wrap around at ends', value: settings.wrapAround,
                    onValueChange: (value: boolean) => {
                        runtimeSettings = { ...runtimeSettings, wrapAround: value }
                        save({ wrapAround: value })
                    },
                }),
            ),
        )
    },
})
