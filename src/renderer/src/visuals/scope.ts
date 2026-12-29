// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createContext, useContext } from 'react'

// Where a piece of Markdown is shown, for the visual blocks and local pictures inside it.
// - session: whose files a file:line or a picture path is looked up in (null: the open folder's repos).
// - source and streaming: the Markdown as written and whether it is still arriving, to tell a fence that is not closed yet.
// - place: how "Ask Claude to fix" names it ("your reply above", "your plan").
export type VisualScope = { session: string | null; source: string; streaming: boolean; place: string }
export const NO_SCOPE: VisualScope = { session: null, source: '', streaming: false, place: 'the text above' }
export const VisualScopeContext = createContext<VisualScope>(NO_SCOPE)
export const useVisualScope = (): VisualScope => useContext(VisualScopeContext)

// The review a change map may read its files from ("from": "review"): the session's newest open one. null: none.
export type ReviewFiles = { title: string; changes: { file: string; diff: string }[] }
export const ReviewFilesContext = createContext<ReviewFiles | null>(null)

// The session's comments on visual blocks, as the board has them (shared/comments.ts VISUAL_ROOT rows). Empty: none,
// or a place with no session (a doc), where parts cannot be commented on.
export type BoardComment = { id: number; root: string; path: string; code: string; text: string; status: 'draft' | 'sent' | 'answered'; reply: string | null; created_at: string }
export const VisualCommentsContext = createContext<BoardComment[]>([])

// Puts text in the chat box (ChatPanel listens). Nothing is sent: the user presses Send.
export const CHAT_PREFILL = 'chat:prefill'
export const prefillChat = (text: string, session: string | null = null): void =>
  void window.dispatchEvent(new CustomEvent(CHAT_PREFILL, { detail: { text, session } }))
