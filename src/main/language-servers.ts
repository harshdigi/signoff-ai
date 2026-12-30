// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../shared/path'
import { createHash } from 'crypto'
import { createReadStream, existsSync, readFileSync } from 'fs'
import { stat } from 'fs/promises'
import { commandOnPath } from './program-path'
import { writeJsonAtomically } from './json-file'
import { APP_SERVERS, knownLanguage, LANGUAGE_SERVERS, languageHelp, type AllowedProgram, type FoundProgram, type InstalledServer, type KnownLanguage, type LanguageHelp, type LanguagesState } from '../shared/language-servers'
import type { ApprovalQuestion } from './addon-approvals'
import type { ApprovedStart, ServerRef } from './lsp-host'
import type { Signer } from './signer'
import type { Store } from './store'

// The app's own language help (SIGNOFF-63): the servers in shared/language-servers.ts, for everyone.
// - Nothing happens at launch. The window asks for the state when a file of a known language first opens, or when
//   Settings → Languages opens.
// - Finding a program only looks it up on the login shell's PATH and reads the file. No program is run to find it.
// - A server starts only after you allowed that exact program in a macOS dialog drawn by the main process: its
//   absolute path, its arguments and the SHA-256 of the file. The record is signed with the install's key, under a
//   kind of its own ('language-server'), so it is not an add-on approval and an add-on approval is not one of these.
// - If the path, the arguments or the file change, it does not start until you allow it again.
export const SERVER_APPROVALS_FILE = 'language-server-approvals.json'
export const serverApprovalsFile = (dataDir: string): string => join(dataDir, SERVER_APPROVALS_FILE)

export type ServerApprovals = Record<string, AllowedProgram>
export type ServerApprovalStore = { read(): ServerApprovals; write(next: ServerApprovals): void }
// sign: only after the macOS dialog. holds: the record is exactly what the app signed last for that server.
export type ServerSeal = { sign(server: string, a: AllowedProgram): void; holds(server: string, a: unknown): boolean }

const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')
export function isAllowedProgram(a: unknown): a is AllowedProgram {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return false
  const r = a as Record<string, unknown>
  return [r.server, r.command, r.path, r.sha256, r.at].every((x) => typeof x === 'string') && isTexts(r.args)
}

// What the signature covers, in a fixed order.
export const sealedProgram = (server: string, a: AllowedProgram): string[] => [server, a.server, a.command, a.path, JSON.stringify(a.args), a.sha256, a.at]

export function signerServerSeal(signer: Signer, db: Store): ServerSeal {
  return {
    sign: (server, a) => signer.seal(db, 'language-server', server, 'dialog', sealedProgram(server, a)),
    holds: (server, a) => isAllowedProgram(a) && signer.sealed(db, 'language-server', server, sealedProgram(server, a))
  }
}

// A file that cannot be read counts as "nothing allowed": every server then waits for you again.
export function fileServerApprovals(file: string): ServerApprovalStore {
  return {
    read: () => {
      if (!existsSync(file)) return {}
      try {
        const r: unknown = JSON.parse(readFileSync(file, 'utf8'))
        return r && typeof r === 'object' && !Array.isArray(r) ? r as ServerApprovals : {}
      } catch (e) {
        console.error(`language servers: ${file} cannot be read, so nothing counts as allowed:`, (e as Error).message)
        return {}
      }
    },
    write: (next) => writeJsonAtomically(file, next)
  }
}

export function memoryServerApprovals(): ServerApprovalStore {
  let data: ServerApprovals = {}
  return { read: () => structuredClone(data), write: (next) => { data = structuredClone(next) } }
}

// The SHA-256 of a program file, read without holding up the app (rust-analyzer is tens of MB).
export function hashFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')))
  })
}

// Finds every known server on PATH. Kept until PATH changes or you press Check again; a hash is kept while the
// file's size, time and inode stay the same, so a program that changed is seen at the next look.
export class ProgramFinder {
  private where: { path: string; found: Map<string, string | null> } | null = null
  private hashed = new Map<string, { stamp: string; sha256: string }>()

  // fresh: look every command up again (Check again). Otherwise only when PATH is not the one last searched.
  async find(path: string, fresh: boolean): Promise<Map<string, FoundProgram | null>> {
    if (fresh || this.where?.path !== path) {
      this.where = { path, found: new Map(LANGUAGE_SERVERS.flatMap((l) => l.servers.map((s) => [s.id, commandOnPath(s.command, path)] as [string, string | null]))) }
    }
    const out = new Map<string, FoundProgram | null>()
    for (const [id, file] of this.where.found) out.set(id, file ? await this.hashOf(file).then((sha256) => ({ path: file, sha256 }), () => null) : null)
    return out
  }

  // One server, looked up and read now: before the dialog, after it, and before every start.
  async findNow(command: string, path: string): Promise<FoundProgram | null> {
    const file = commandOnPath(command, path)
    return file ? { path: file, sha256: await hashFile(file) } : null
  }

  private async hashOf(file: string): Promise<string> {
    const st = await stat(file)
    const stamp = `${st.size}:${st.mtimeMs}:${st.ino}`
    const have = this.hashed.get(file)
    if (have?.stamp === stamp) return have.sha256
    const sha256 = await hashFile(file)
    this.hashed.set(file, { stamp, sha256 })
    return sha256
  }
}

// The words of the macOS dialog that turns a language's help on. The technical part is behind "Details…".
export function serverQuestion(l: Pick<KnownLanguage, 'name'>, s: InstalledServer, changed: boolean): ApprovalQuestion {
  return {
    message: `Turn on smarter help for ${l.name}?`,
    detail: [
      ...(changed ? [`${s.name} changed since you last allowed it.`, ''] : []),
      `Signoff AI will run ${s.name}, a program already on this computer, while you have ${l.name} files open. It gives go to definition, hover and error marks.`,
      '',
      'It runs as you, like any program you start. Signoff AI installs nothing.',
      ...(s.unverified ? ['', 'This server is less tested here: it may need adjusting.'] : [])
    ].join('\n'),
    details: [
      `Program: ${s.path}`,
      `Arguments: ${s.args.length ? s.args.join(' ') : '(none)'}`,
      `File hash (SHA-256): ${s.sha256}`,
      '',
      'One copy runs per repo, started when you open a file and stopped after 10 idle minutes and when you quit. It never runs in a folder you have not trusted.',
      'If the program file, its place or its arguments change, Signoff AI asks again before running it.'
    ].join('\n'),
    checkbox: null,
    yes: 'Allow',
    no: 'Not now'
  }
}

export type ConfirmServer = (q: ApprovalQuestion) => Promise<{ ok: boolean }>
export type LanguageChoices = { never: string[]; picked: Record<string, string> }
export type LanguageServersDeps = {
  approvals: ServerApprovalStore
  seal: ServerSeal
  // Your choices, kept with the app's settings: languages you said never for, and the server picked per language.
  choices: () => LanguageChoices
  saveChoices: (next: LanguageChoices) => void
  path: () => string
  onChanged: () => void
  log: (line: string) => void
  now?: () => Date
}

export class LanguageServers {
  private finder = new ProgramFinder()
  private dialogs: Promise<unknown> = Promise.resolve()
  private unsigned = new Set<string>()

  constructor(private deps: LanguageServersDeps) {}

  // Every known language as it stands now. fresh: look for the programs again (Check again).
  async state(fresh: boolean): Promise<LanguagesState> {
    const found = await this.finder.find(this.deps.path(), fresh)
    const allowed = this.allowed()
    const { never, picked } = this.deps.choices()
    return {
      languages: LANGUAGE_SERVERS.map((l) => languageHelp(l, (id) => found.get(id) ?? null, (id) => allowed[id], picked[l.id], never.includes(l.id))),
      checkedAt: (this.deps.now?.() ?? new Date()).toISOString()
    }
  }

  // The one way a server is allowed: you are asked in a macOS dialog, and what is kept is what it showed.
  // - The program is looked up and read again after you answer. If it changed meanwhile, nothing is allowed.
  // - One dialog at a time.
  turnOn(languageId: string, confirm: ConfirmServer): Promise<{ asked: boolean; allowed: boolean }> {
    const run = this.dialogs.then(() => this.turnOnNow(languageId, confirm), () => this.turnOnNow(languageId, confirm))
    this.dialogs = run.catch(() => undefined)
    return run
  }

  private async turnOnNow(languageId: string, confirm: ConfirmServer): Promise<{ asked: boolean; allowed: boolean }> {
    const l = this.language(languageId)
    const help = await this.one(l)
    if (!help.server) throw new Error(`No language server for ${l.name} is installed. Settings → Languages lists the install commands.`)
    if (help.status === 'on' || (help.status === 'never' && this.exact(help))) {
      this.setNever(l.id, false)
      return { asked: false, allowed: true }
    }
    const shown = help.server
    const answer = await confirm(serverQuestion(l, shown, !!this.allowed()[shown.id]))
    if (!answer.ok) return { asked: true, allowed: false }
    const again = await this.finder.findNow(shown.command, this.deps.path())
    if (again?.path !== shown.path || again.sha256 !== shown.sha256) throw new Error(`${shown.name} changed while you were deciding, so nothing was allowed. Turn it on again.`)
    const approval: AllowedProgram = { server: shown.id, command: shown.command, path: shown.path, args: [...shown.args], sha256: shown.sha256, at: (this.deps.now?.() ?? new Date()).toISOString() }
    // Signed first: if the file write fails, the old record no longer holds and the server waits for you again.
    const before = this.allowed()
    this.deps.seal.sign(shown.id, approval)
    this.deps.approvals.write({ ...before, [shown.id]: approval })
    this.deps.log(`language servers: you allowed ${[shown.path, ...shown.args].join(' ')} for ${l.name}`)
    this.setNever(l.id, false)
    this.deps.onChanged()
    return { asked: true, allowed: true }
  }

  // "Never for Ruby", and its undo. Turning help back on never allows a program: that is turnOn's dialog.
  setNever(languageId: string, never: boolean): void {
    const l = this.language(languageId)
    const c = this.deps.choices()
    if (c.never.includes(l.id) === never) return
    this.deps.saveChoices({ ...c, never: never ? [...c.never, l.id] : c.never.filter((x) => x !== l.id) })
    this.deps.onChanged()
  }

  // Which server to use when more than one is installed. The other one still needs its own approval.
  pick(languageId: string, serverId: string): void {
    const l = this.language(languageId)
    if (!l.servers.some((s) => s.id === serverId)) throw new Error(`${serverId} is not a language server for ${l.name}`)
    const c = this.deps.choices()
    this.deps.saveChoices({ ...c, picked: { ...c.picked, [l.id]: serverId } })
    this.deps.onChanged()
  }

  // The server to start, by its id: only the one in use for its language, and only as you allowed it. The program
  // file is read again here, every time. Throws when anything differs; the window then shows the bar again.
  async toStart(serverId: string): Promise<ServerRef> {
    const l = LANGUAGE_SERVERS.find((x) => x.servers.some((s) => s.id === serverId))
    if (!l) throw new Error(`no language server ${serverId}`)
    const help = await this.one(l)
    if (help.status === 'never') throw new Error(`smarter help for ${l.name} is off`)
    if (help.server?.id !== serverId) throw new Error(`${serverId} is not the language server in use for ${l.name}`)
    if (help.status !== 'on') {
      this.deps.onChanged()
      throw new Error(help.status === 'changed' ? `${help.server.name} changed since you allowed it. Allow it again to use it.` : `${help.server.name} is not allowed yet`)
    }
    const program: ApprovedStart = { path: help.server.path, args: [...help.server.args] }
    return { addonId: APP_SERVERS, hash: help.server.sha256, spec: { id: serverId, languages: [...l.languages], command: help.server.command, args: [...help.server.args] }, program }
  }

  // The ids of one language's servers (to stop them when it is switched off).
  serversOf(languageId: string): string[] {
    return this.language(languageId).servers.map((s) => s.id)
  }

  private language(id: string): KnownLanguage {
    const l = knownLanguage(String(id))
    if (!l) throw new Error(`no language ${String(id)}`)
    return l
  }

  // One language, with its programs looked up and read now (not from what was kept).
  private async one(l: KnownLanguage): Promise<LanguageHelp> {
    const found = new Map<string, FoundProgram | null>()
    for (const s of l.servers) found.set(s.id, await this.finder.findNow(s.command, this.deps.path()))
    const allowed = this.allowed()
    const { never, picked } = this.deps.choices()
    return languageHelp(l, (id) => found.get(id) ?? null, (id) => allowed[id], picked[l.id], never.includes(l.id))
  }

  // You said never, but the program is still exactly the one you allowed: switching back on needs no new dialog.
  private exact(help: LanguageHelp): boolean {
    const a = help.server ? this.allowed()[help.server.id] : undefined
    return !!help.server && !!a && a.path === help.server.path && a.sha256 === help.server.sha256 && a.command === help.server.command && a.args.join('\0') === help.server.args.join('\0')
  }

  // The approvals that count: only those the app signed exactly as they stand. Another is dropped and logged once.
  private allowed(): ServerApprovals {
    const out: ServerApprovals = {}
    for (const [id, a] of Object.entries(this.deps.approvals.read())) {
      if (this.deps.seal.holds(id, a)) {
        out[id] = a
        continue
      }
      const key = `${id} ${JSON.stringify(a)}`
      if (this.unsigned.has(key)) continue
      this.unsigned.add(key)
      this.deps.log(`language servers: an approval for ${id} was not made in the app's dialog, so it is ignored`)
    }
    return out
  }
}
