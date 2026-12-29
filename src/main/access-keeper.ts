// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { accessFor, type Access, type Person, type Policy } from '../shared/access'
import type { Vault } from './signer'

// Keeps the last answer about access and says what holds now (SIGNOFF-68).
// - The answer is asked for at start and every CHECK_EVERY_MS. A check that fails changes nothing: the last answer
//   holds for OFFLINE_MS, and `problem` says why the check failed.
// - After that the state is 'connect': a lock could otherwise be avoided by cutting the network off.
// - The answer and the sign-in are kept in one file the Keychain encrypts. Without a Keychain they last for this run.
//   A file that was changed or cannot be read counts as none: sign in again.
// - A clock set back does not add days: time never runs behind the latest moment seen since the last check.
export const ACCESS_FILE = 'access'
export const CHECK_EVERY_MS = 6 * 3600_000
export const OFFLINE_MS = 14 * 24 * 3600_000

// uid: Firebase's number for the account; email: confirmed, in small letters.
export type SignedIn = { uid: string; email: string; refreshToken: string }
export type Answer = { policy: Policy; person: Person; at: number } // at: the server's clock
export type CheckIn = (who: SignedIn) => Promise<{ answer: Answer; refreshToken: string }>
type Kept = { who: SignedIn; answer: Answer | null; seen: number }

export type Standing =
  | { state: 'sign-in' }
  | { state: 'connect'; email: string; problem: string | null }
  | (Access & { email: string; policy: Policy; checkedAt: number; problem: string | null })

// The service says the sign-in itself is over (revoked, or the account is gone).
export class SignInEnded extends Error {}

export class AccessKeeper {
  private kept: Kept | null
  private problem: string | null = null
  private running: Promise<void> | null = null

  constructor(private o: { file: string; vault: Vault; version: string; checkIn: CheckIn; now?: () => number; changed?: () => void }) {
    this.kept = this.read()
  }

  standing(): Standing {
    if (!this.kept) return { state: 'sign-in' }
    const { who, answer } = this.kept
    const now = this.clock()
    if (!answer || now - answer.at > OFFLINE_MS) return { state: 'connect', email: who.email, problem: this.problem }
    return { ...accessFor(answer.policy, answer.person, this.o.version, now), email: who.email, policy: answer.policy, checkedAt: answer.at, problem: this.problem }
  }

  who(): SignedIn | null {
    return this.kept?.who ?? null
  }

  async signedIn(who: SignedIn): Promise<void> {
    this.kept = { who, answer: null, seen: 0 }
    this.save()
    await this.check()
  }

  signOut(): void {
    this.kept = null
    this.problem = null
    rmSync(this.o.file, { force: true })
    this.o.changed?.()
  }

  // One check at a time; a second call waits for the first.
  check(): Promise<void> {
    this.running ??= this.ask().finally(() => { this.running = null })
    return this.running
  }

  private async ask(): Promise<void> {
    const asked = this.kept
    if (!asked) return
    try {
      const r = await this.o.checkIn(asked.who)
      if (this.kept !== asked) return // signed out, or someone else signed in, meanwhile
      this.kept = { who: { ...asked.who, refreshToken: r.refreshToken }, answer: r.answer, seen: r.answer.at }
      this.problem = null
      this.save()
    } catch (e) {
      if (this.kept !== asked) return
      if (e instanceof SignInEnded) return this.signOut()
      this.problem = (e as Error).message
      console.warn('access check failed, the last answer still holds:', this.problem)
    }
    this.o.changed?.()
  }

  private clock(): number {
    const now = (this.o.now ?? Date.now)()
    const k = this.kept!
    if (now <= k.seen) return k.seen
    // Written at most once an hour: enough for a limit counted in days.
    const write = now - k.seen > 3600_000
    k.seen = now
    if (write) this.save()
    return now
  }

  private read(): Kept | null {
    if (!existsSync(this.o.file) || !this.o.vault.available()) return null
    try {
      return JSON.parse(this.o.vault.decrypt(readFileSync(this.o.file))) as Kept
    } catch (e) {
      console.warn('the saved sign-in cannot be read, so sign in again:', (e as Error).message)
      return null
    }
  }

  private save(): void {
    if (!this.o.vault.available()) return console.warn('no system keychain: the sign-in lasts until the app quits')
    const tmp = `${this.o.file}.${process.pid}.tmp`
    writeFileSync(tmp, this.o.vault.encrypt(JSON.stringify(this.kept)), { mode: 0o600 })
    renameSync(tmp, this.o.file)
  }
}
