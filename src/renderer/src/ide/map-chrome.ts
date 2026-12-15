// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { toRows } from '../chat/transcript'

// The Map β tab's surroundings (SIGNOFF-51): chat bar, context sidebar and keys. Pure, so tested.

// The chat message for the map's chat bar. context: the picked node, said once before the text.
export function messageWithContext(text: string, context: string | null): string {
  const body = text.trim()
  return context ? `About ${context}: ${body}` : body
}

// The sidebar's width: at least SIDE_MIN, at most half the tab. On a tab narrower than twice SIDE_MIN, SIDE_MIN wins.
export const SIDE_MIN = 280
export const SIDE_DEFAULT = 340
export function clampSideWidth(want: number, tabWidth: number): number {
  return Math.round(Math.max(SIDE_MIN, Math.min(want, tabWidth / 2)))
}

// Claude's latest reply in a chat's events (what the Chat tab shows as text). null: none in these events.
export function latestReply(events: Record<string, unknown>[]): string | null {
  const rows = toRows(events as never[])
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]
    if (r.kind === 'text') return r.text
  }
  return null
}

// The map's keys. Typing in a field is left alone; so are keys with ⌘, Ctrl or ⌥ (the app's own shortcuts).
export type MapKeyAction = 'fit' | 'deselect' | 'zoom-in' | 'zoom-out' | 'level-out' | 'level-in' | 'focus-chat'
const KEYS: Record<string, MapKeyAction> = {
  f: 'fit', F: 'fit', Escape: 'deselect', '+': 'zoom-in', '=': 'zoom-in', '-': 'zoom-out', _: 'zoom-out', '[': 'level-out', ']': 'level-in', '/': 'focus-chat'
}
export function mapKeyAction(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, inField: boolean): MapKeyAction | null {
  if (inField || e.metaKey || e.ctrlKey || e.altKey) return null
  return KEYS[e.key] ?? null
}
export const isTextField = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || !!el.isContentEditable)
}

// The minimap shows only when the canvas has room for it.
export const MINIMAP_MIN_WIDTH = 700
