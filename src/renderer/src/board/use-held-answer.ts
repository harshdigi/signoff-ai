// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useSyncExternalStore } from 'react'
import { HeldAnswers, type HeldAnswer } from './held-answer'

// One for the window (held-answer.ts).
export const heldAnswers = new HeldAnswers()
window.addEventListener('pagehide', () => heldAnswers.sendAll())

export const useHeldAnswer = (id: string): HeldAnswer | undefined => useSyncExternalStore(heldAnswers.subscribe, () => heldAnswers.get(id))
