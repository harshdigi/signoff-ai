// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// The app's plain words, in one place: one word per concept. Display only: stored data keeps its own values.
// - decision, review, action, level, tab: the Simple layout's names (Pro keeps its own).
// - needsYou, advancedTools, asks, justTalk: the same in both layouts.
// - Ids (decision and review) still show next to these words, as small grey text.
// - Shared: the app's notices (activity-notify.ts) use the same words.
export const PLAIN = {
  decision: 'Question',
  review: 'Change to review',
  action: { consent: 'Approve or decline', terminal: 'Run a command' },
  level: { ask: 'Ask first', inform: 'Just tell me', auto: 'Decide yourself' },
  // Session tabs that are renamed in Simple; the others keep their Pro name.
  tab: { chat: 'Chat', files: 'Changes', decisions: 'Questions', tests: 'Tests', terminals: 'Terminal' },
  // Inside the Questions tab: what is settled, and the changes proposed.
  inner: { decisions: 'Settled', reviews: 'Changes' },
  // What waits on you: the rail, its side view.
  needsYou: 'Needs you',
  // The layout switch (stored as layout: simple = off, pro = on).
  advancedTools: 'Show advanced tools',
  // How much Claude asks. ask / planFirst / factory / fullAskPush / full are the autonomy presets (shared/autonomy.ts MODES), 1:1.
  asks: { chip: 'Claude asks', ask: 'Everything', planFirst: 'The important things', factory: 'Key decisions and the result', fullAskPush: 'Before a push or pull request', full: 'Nothing, runs on its own', custom: 'Custom' },
  // Discuss (shared/autonomy.ts): Claude talks it through and posts nothing.
  justTalk: 'Just talk for now'
} as const satisfies {
  decision: string; review: string
  action: Record<'consent' | 'terminal', string>
  level: Record<'ask' | 'inform' | 'auto', string>
  tab: Record<string, string>
  inner: Record<'decisions' | 'reviews', string>
  needsYou: string; advancedTools: string; justTalk: string
  asks: Record<'chip' | 'ask' | 'planFirst' | 'factory' | 'fullAskPush' | 'full' | 'custom', string>
}
export type PlainWords = typeof PLAIN
