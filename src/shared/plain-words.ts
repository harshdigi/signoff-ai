// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// The Simple layout's words, in one place. Display only: the data and Pro's words stay as they are.
// - Ids (decision and review) still show next to these words, as small grey text.
// - Shared: the app's notices (activity-notify.ts) use the same words.
export const PLAIN = {
  decision: 'Question',
  review: 'Change to review',
  action: { consent: 'Approve or decline', terminal: 'Run a command' },
  level: { ask: 'Ask first', inform: 'Just tell me', auto: 'Decide yourself' },
  // Session tabs that are renamed in Simple; the others keep their Pro name.
  tab: { chat: 'Chat', files: 'Changes', decisions: 'Questions' }
} as const satisfies {
  decision: string; review: string
  action: Record<'consent' | 'terminal', string>
  level: Record<'ask' | 'inform' | 'auto', string>
  tab: Record<string, string>
}
export type PlainWords = typeof PLAIN
