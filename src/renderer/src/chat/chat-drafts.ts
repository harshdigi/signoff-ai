// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Each session keeps its own unsent message: text, pasted images and attached files.
// - Switching sessions stores what is in the box under the session left, and brings back the one opened.
// - Kept in memory only: a window reload starts every box empty.
// - "new" is the box before a session exists (New session).
export type ChatDraft<I, A> = { input: string; images: I[]; attached: A[] }
export const NEW_CHAT_DRAFT = 'new'

const isEmpty = <I, A>(d: ChatDraft<I, A>): boolean => !d.input.trim() && !d.images.length && !d.attached.length

// Stores `current` under `from` (or forgets `from` when it is empty) and returns what `to` had, taking it out of the store.
export function swapDraft<I, A>(drafts: Map<string, ChatDraft<I, A>>, from: string, to: string, current: ChatDraft<I, A>): ChatDraft<I, A> {
  if (isEmpty(current)) drafts.delete(from)
  else drafts.set(from, current)
  const next = drafts.get(to) ?? { input: '', images: [], attached: [] }
  drafts.delete(to)
  return next
}
