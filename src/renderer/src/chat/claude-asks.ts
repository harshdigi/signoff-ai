// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { PLAIN } from '../../../shared/plain-words'
import type { Item } from './autonomy-choice'

// "Claude asks": one control for how much Claude asks you.
// - The choices are the autonomy presets ask / planFirst / factory / fullAskPush / full, 1:1 (shared/autonomy.ts MODES). Nothing new is stored.
// - A choice that hands work to Claude only works while the chat's Claude Code permission mode is Auto
//   (shared/autonomy.ts delegate). The app never switches that mode by itself: it asks once.
export const ASK_CHOICES = ['ask', 'planFirst', 'factory', 'fullAskPush', 'full'] as const
export type AskChoice = (typeof ASK_CHOICES)[number]

export const ASK_DETAIL: Record<AskChoice, string> = {
  ask: 'Claude stops for every choice and every change.',
  planFirst: 'You approve the plan first. Then Claude writes code, fixes tests and commits on its own. It asks before pushing or opening a pull request.',
  factory: 'For a factory job. Claude names, tests, splits, builds and commits inside the requirement you signed. Still waits for you: the requirement, behaviour, data and product choices, sensitive changes, pushing, and the result.',
  fullAskPush: 'Claude plans, builds and commits on its own. It asks before a push or a pull request, so nothing leaves this computer without you.',
  full: 'Claude plans, builds, pushes and opens the pull request without stopping.'
}

const isChoice = (mode: string): mode is AskChoice => (ASK_CHOICES as readonly string[]).includes(mode)
// A preset's plain name; anything else (a mix made in Customize) is Custom.
export const askLabel = (mode: string): string => (isChoice(mode) ? PLAIN.asks[mode] : PLAIN.asks.custom)
// Just talk is on: the preset waits, so the chip says that instead of a choice that is not acting.
export const TALKING = { chip: 'Just talking', note: 'Claude only talks for now: it changes no files and posts no questions.', off: 'Let it work' }
export const chipLabel = (mode: string): string => `${PLAIN.asks.chip}: ${askLabel(mode)}`

// ---- Auto mode --------------------------------------------------------------------------------------------------
export const needsAutoMode = (a: { items: string[] }): boolean => a.items.length > 0
// in-effect: the choice works as it reads. ask: put the one question. declined: the user said Not now.
// In ask and declined the chip says the choice is not in effect.
export type AutoModeState = 'in-effect' | 'ask' | 'declined'
export function autoModeState(a: { items: string[] }, claudeMode: string | null, declined: boolean): AutoModeState {
  if (!needsAutoMode(a) || claudeMode === 'auto') return 'in-effect'
  return declined ? 'declined' : 'ask'
}
export const AUTO_QUESTION = { chat: 'This needs Auto mode for this chat. Switch now?', newChats: 'This needs Auto mode for new chats. Switch now?' }
export const NOT_IN_EFFECT = 'not in effect'

// ---- the items that always ask ----------------------------------------------------------------------------------
// One short word per locked item (shared/autonomy.ts LOCKED); two items can share a word.
export const LOCKED_WORDS: Record<string, string> = {
  'lock.deploy': 'production', 'lock.prodData': 'production', 'lock.merge': 'merges', 'lock.main': 'pushes to main',
  'lock.delete': 'deletes', 'lock.messages': 'messages to people', 'lock.money': 'money', 'lock.secrets': 'secrets'
}
// The locked items as one sentence. An item with no short word is named in full, never left out.
export function alwaysAsks(locked: Item[]): string {
  const words = [...new Set(locked.map((i) => LOCKED_WORDS[i.id] ?? i.label.toLowerCase()))]
  if (!words.length) return ''
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
  return `Always asks: ${list}`
}
