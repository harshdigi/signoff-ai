// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { addToThread, now } from '../shared/board'
import { claimsAnswer, PROOF_KINDS, readSignature, recordedByClaude, signedFields, writeSignature, type Origin, type ProofKind, type SealKind, type Who } from '../shared/proof'
import type { Store } from './store'

// Signs the answers you give in the app, and checks them before anything acts on one (SIGNOFF-61, finding H5).
// - The key is made once per install and lives only in this process and in its key file, which macOS's Keychain
//   encrypts (Electron safeStorage). It is never written to the store and never passed to a session.
// - sign: only the main process calls it, right after the window (or a dialog) recorded your answer.
// - who: 'user' for a row whose signature fits it as it is now; 'claude' for one Claude may record itself; else null.

const KEY_BYTES = 32
export const KEY_FILE = 'signing-key'

// How the key file is encrypted. The app passes Electron's safeStorage; tests pass their own.
// missing: why there is none, in words for the user.
export type Vault = { missing?: string; available(): boolean; encrypt(text: string): Buffer; decrypt(data: Buffer): string }
// kept: the key will be the same at the next start. Not kept: answers signed in this run stop counting after a restart.
export type LoadedKey = { key: Buffer; created: boolean; kept: boolean; problem: string | null }

// Reads the install's key, or makes it.
// - No key file: a new key is made and saved (created).
// - The Keychain cannot be used, or the file does not decrypt: a key for this run only, and the file is left as it is,
//   so a Keychain prompt you dismissed once does not throw the real key away. `problem` says which.
export function loadKey(file: string, vault: Vault): LoadedKey {
  const forThisRun = (problem: string): LoadedKey => ({ key: randomBytes(KEY_BYTES), created: false, kept: false, problem })
  if (!vault.available()) return forThisRun(vault.missing ?? 'the system keychain is not available')
  if (existsSync(file)) {
    try {
      const key = Buffer.from(vault.decrypt(readFileSync(file)), 'base64')
      if (key.length !== KEY_BYTES) throw new Error('the key has the wrong length')
      return { key, created: false, kept: true, problem: null }
    } catch (e) {
      return forThisRun(`the signing key could not be read (${(e as Error).message})`)
    }
  }
  const key = randomBytes(KEY_BYTES)
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, vault.encrypt(key.toString('base64')), { mode: 0o600 })
  renameSync(tmp, file)
  return { key, created: true, kept: true, problem: null }
}

export class Signer {
  constructor(private key: Buffer) {}

  private mac(kind: ProofKind | SealKind, origin: Origin, fields: (string | null)[]): Buffer {
    return createHmac('sha256', this.key).update(JSON.stringify([kind, origin, ...fields])).digest()
  }

  // Signs the row as it is now. Call it in the same transaction as the write it vouches for.
  sign(db: Store, kind: ProofKind, ref: string, origin: Origin): void {
    const fields = signedFields(db, kind, ref)
    if (!fields) throw new Error(`nothing to sign: no ${kind} ${ref}`)
    writeSignature(db, kind, ref, { mac: this.mac(kind, origin, fields).toString('hex'), origin, signed_at: now() })
  }

  // The row has a signature of ours that fits it as it is now.
  signed(db: Store, kind: ProofKind, ref: string): boolean {
    const [fields, s] = [signedFields(db, kind, ref), readSignature(db, kind, ref)]
    if (!fields || !s || !/^[0-9a-f]{64}$/.test(s.mac)) return false
    return timingSafeEqual(Buffer.from(s.mac, 'hex'), this.mac(kind, s.origin, fields))
  }

  // A record kept outside the store's rows (an add-on approval): signed over the fields given. The signature in the
  // store is the one that counts for that ref, so an older signed copy of the record no longer fits once it is replaced.
  seal(db: Store, kind: SealKind, ref: string, origin: Origin, fields: (string | null)[]): void {
    writeSignature(db, kind, ref, { mac: this.mac(kind, origin, fields).toString('hex'), origin, signed_at: now() })
  }

  // The fields are exactly what this app signed last for that ref.
  sealed(db: Store, kind: SealKind, ref: string, fields: (string | null)[]): boolean {
    const s = readSignature(db, kind, ref)
    if (!s || !/^[0-9a-f]{64}$/.test(s.mac)) return false
    return timingSafeEqual(Buffer.from(s.mac, 'hex'), this.mac(kind, s.origin, fields))
  }

  // Whose answer this is, or null when nobody's: not answered, or written by something else.
  who(db: Store, kind: ProofKind, ref: string): Who | null {
    if (!claimsAnswer(db, kind, ref)) return null
    return this.signed(db, kind, ref) ? 'user' : recordedByClaude(db, kind, ref) ? 'claude' : null
  }

  // Once, at the update that brought signing: every answer already in the store is signed as it stands
  // (origin 'grandfathered'), so nothing answered before the update is asked again. Claude's own stay Claude's.
  grandfather(db: Store): Record<ProofKind, number> {
    const refs: Record<ProofKind, string> = {
      decision: "SELECT id FROM decisions WHERE status IN ('answered', 'applied')",
      approval: "SELECT id FROM approvals WHERE status IN ('allowed', 'denied')",
      review: "SELECT id FROM reviews WHERE status IN ('accepted', 'changes_requested')"
    }
    const done: Record<ProofKind, number> = { decision: 0, approval: 0, review: 0 }
    db.transaction(() => {
      for (const kind of PROOF_KINDS) {
        for (const { id } of db.prepare(refs[kind]).all() as { id: string }[]) {
          if (recordedByClaude(db, kind, id) || readSignature(db, kind, id)) continue
          this.sign(db, kind, id, 'grandfathered')
          done[kind]++
        }
      }
    })()
    return done
  }
}

// What `signoff wait` and Plan first ask (cli-server.ts `who`): whose answer a card carries.
// An answer that is nobody's (written from outside the app, changed after you gave it, or signed with a key that is
// gone) would leave its card looking answered while its session waits for ever. So the card is opened again, with a
// note of what was there, and `tell` lets the user know. Permission prompts are put back by the approval desk.
export const NOT_COUNTED = 'An answer here was not made in the app, so it does not count'
export function whoOrOpenAgain(db: Store, signer: Signer, kind: ProofKind, ref: string, tell: (kind: ProofKind, ref: string) => void): Who | null {
  const who = signer.who(db, kind, ref)
  if (who || kind === 'approval' || !claimsAnswer(db, kind, ref)) return who
  db.transaction(() => {
    if (kind === 'decision') {
      const d = db.prepare('SELECT answer, answered_by FROM decisions WHERE id = ?').get(ref) as { answer: string | null; answered_by: string | null }
      db.prepare("UPDATE decisions SET status = 'open', answer = NULL, answered_by = NULL, answered_at = NULL, applied_by = NULL, applied_at = NULL, updated_at = ? WHERE id = ?").run(now(), ref)
      addToThread(db, ref, 'board', `${NOT_COUNTED}. It said: ${d.answer ?? ''} (recorded as ${d.answered_by ?? 'nobody'}). Answer it again.`)
    } else db.prepare("UPDATE reviews SET status = 'open', submitted_at = NULL, note = ?, updated_at = ? WHERE id = ?").run(`${NOT_COUNTED}. Submit it again.`, now(), ref)
  })()
  tell(kind, ref)
  return null
}

// Start-up, in one place: the key, and the one-time signing of what was answered before this version.
// - storeWas: the store's schema version before this start upgraded it (store/index.ts storeVersion).
// - Grandfathering needs both: the key was made just now, and the store came from before signatures (below SIGNED_FROM).
//   A store that already had signatures with no key file means the key was lost: nothing is signed for it.
export const SIGNED_FROM = 37
export function startSigner(db: Store, file: string, vault: Vault, storeWas: number, log: (line: string) => void): { signer: Signer; problem: string | null } {
  const k = loadKey(file, vault)
  const signer = new Signer(k.key)
  if (k.problem) log(`answers: ${k.problem}; answers given in this run count until the app restarts, earlier ones read as not answered`)
  if (k.created && storeWas > 0 && storeWas < SIGNED_FROM) {
    const n = signer.grandfather(db)
    log(`answers from before this version kept as they are: ${n.decision} decisions, ${n.approval} permission answers, ${n.review} reviews`)
  } else if (k.created && storeWas >= SIGNED_FROM) log('answers: a new signing key was made for a board that already had signed answers; those read as not answered')
  return { signer, problem: k.problem }
}
