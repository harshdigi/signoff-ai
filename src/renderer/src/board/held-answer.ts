// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// A one-click answer waits UNDO_MS before it is sent, so a wrong click can be taken back.
// - Until then nothing is stored, signed or told to the session: Undo only drops it.
// - Kept outside the cards: it is sent even when its card is no longer on screen, and every copy of the card shows it.
// - A send that fails is kept with its reason; the card stays open and shows it.
export const UNDO_MS = 5000
export type HeldAnswer = { text: string; sendsAt: number; state: 'held' | 'sending' | 'failed'; error: string | null }
// Resolves to why it was not sent, or null.
type Send = () => Promise<string | null>

export class HeldAnswers {
  private held = new Map<string, HeldAnswer>()
  private sends = new Map<string, { send: Send; timer: ReturnType<typeof setTimeout> }>()
  private listeners = new Set<() => void>()

  get = (id: string): HeldAnswer | undefined => this.held.get(id)
  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb)
    return () => { this.listeners.delete(cb) }
  }
  private set(id: string, h: HeldAnswer | null): void {
    if (h) this.held.set(id, h)
    else this.held.delete(id)
    for (const cb of this.listeners) cb()
  }

  // The first answer stands until it is undone: a second click on the card does not replace it.
  hold(id: string, text: string, send: Send): void {
    if (this.sends.has(id) || this.held.get(id)?.state === 'sending') return
    this.sends.set(id, { send, timer: setTimeout(() => void this.sendNow(id), UNDO_MS) })
    this.set(id, { text, sendsAt: Date.now() + UNDO_MS, state: 'held', error: null })
  }
  undo(id: string): void {
    const waiting = this.sends.get(id)
    if (!waiting) return
    clearTimeout(waiting.timer)
    this.sends.delete(id)
    this.set(id, null)
  }
  async sendNow(id: string): Promise<void> {
    const waiting = this.sends.get(id)
    const h = this.held.get(id)
    if (!waiting || !h) return
    clearTimeout(waiting.timer)
    this.sends.delete(id)
    this.set(id, { ...h, state: 'sending' })
    const error = await waiting.send()
    this.set(id, error ? { ...h, state: 'failed', error } : null)
  }
  // The window is closing: what is held goes now.
  sendAll(): void {
    for (const id of [...this.sends.keys()]) void this.sendNow(id)
  }
}
