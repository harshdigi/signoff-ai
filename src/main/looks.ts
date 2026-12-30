// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join, resolve } from '../shared/path'
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import blossom from './looks/blossom.signoff-look.json?raw'
import graphiteMono from './looks/graphite-mono.signoff-look.json?raw'
import ledger from './looks/ledger.signoff-look.json?raw'
import signHere from './looks/sign-here.signoff-look.json?raw'
import terminalGreen from './looks/terminal-green.signoff-look.json?raw'
import { LOOK_FILE_END, LOOK_ID, LOOK_MAX_BYTES, lookText } from '../shared/look'
import type { LookEntry, LookList } from '../shared/look-api'
import { checkLook, type House, type LookCheck } from '../shared/look-gate'

// Looks on this computer (SIGNOFF-61): the ones the app ships, and the files in <data folder>/looks/.
// - A look is data. Nothing in a look file is run, and nothing here needs developer tools.
// - Every look, shipped or yours, goes through the same check (shared/look-gate.ts checkLook) each time it is read.
// - Only plain files directly in the folder are read. A link (the folder or a file) is refused, never followed.
// - A saved look is written by the app in its own words (lookText), not copied from what was given.
// The looks the app ships, as the text of their files; the first is the default.
export const BUILTIN_LOOKS: readonly { stem: string; text: string }[] = [
  { stem: 'sign-here', text: signHere }, { stem: 'ledger', text: ledger }, { stem: 'terminal-green', text: terminalGreen },
  { stem: 'blossom', text: blossom }, { stem: 'graphite-mono', text: graphiteMono }
]
// A look's file name without its ending: lowercase letters, digits and dashes. Also the part of its id after "user:".
export const LOOK_STEM = /^[a-z0-9][a-z0-9-]{0,63}$/
// More files than this in the folder: the rest are named in `ignored`, not read.
export const MAX_LOOK_FILES = 200

// The file of one look in `dir`. Throws for a name that could point anywhere else.
export function lookPath(dir: string, stem: string): string {
  if (!LOOK_STEM.test(stem)) throw new Error(`"${stem.slice(0, 80)}" is not a look's file name: lowercase letters, digits and dashes only`)
  const path = join(resolve(dir), stem + LOOK_FILE_END)
  if (dirname(path) !== resolve(dir)) throw new Error(`the look ${stem} is not directly in the looks folder`)
  return path
}

// A look file's text. Refused: a link, anything that is not a plain file, a file over the size limit.
export function readLookFile(path: string): string {
  if (lstatSync(path).isSymbolicLink()) throw new Error('it is a link, and looks are never read through links')
  // O_NOFOLLOW (not on Windows, hence the check above): a link put there after that check still fails to open.
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const st = fstatSync(fd)
    if (!st.isFile()) throw new Error('it is not a plain file')
    if (st.size > LOOK_MAX_BYTES) throw new Error(`it is ${Math.ceil(st.size / 1024)} KB, and a look can be at most ${LOOK_MAX_BYTES / 1024} KB`)
    return readFileSync(fd, 'utf8')
  } finally {
    closeSync(fd)
  }
}

const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)

export class LookStore {
  // house: asked for at each check, so a build fault in it (look-house.ts) fails the looks calls, not the app's start.
  constructor(private dir: string, private house: () => House, private builtins: readonly { stem: string; text: string }[] = BUILTIN_LOOKS) {}

  // The looks folder when it is there; null when not made yet. A link in its place is refused.
  private folder(): string | null {
    let st
    try {
      st = lstatSync(this.dir)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
    if (st.isSymbolicLink()) throw new Error(`The looks folder is a link, and looks are never read through links: ${this.dir}`)
    if (!st.isDirectory()) throw new Error(`The looks folder is not a folder: ${this.dir}`)
    return this.dir
  }

  private entry(id: string, builtin: boolean, text: string, nameIfBroken: string): LookEntry {
    const check = checkLook(this.house(), text)
    return { ...check, id, builtin, name: check.look?.name ?? nameIfBroken }
  }

  private builtin(b: { stem: string; text: string }): LookEntry {
    return this.entry(`builtin:${b.stem}`, true, b.text, b.stem)
  }

  // A file of yours as an entry. A file that cannot be read is still listed, with the reason, so it can be removed.
  private mine(dir: string, stem: string): LookEntry {
    try {
      return this.entry(`user:${stem}`, false, readLookFile(lookPath(dir, stem)), stem)
    } catch (e) {
      return { ok: false, look: null, applied: null, problems: [`This file cannot be read: ${(e as Error).message}`], tightest: null, id: `user:${stem}`, builtin: false, name: stem }
    }
  }

  // Shipped looks first, then yours by name. ignored: what is in the folder but was not read, and why.
  list(): LookList {
    const shipped = this.builtins.map((b) => this.builtin(b))
    const dir = this.folder()
    if (!dir) return { looks: shipped, ignored: [] }
    const ignored: string[] = []
    const stems: string[] = []
    for (const d of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!d.name.endsWith(LOOK_FILE_END)) continue // not a look file: the folder may hold other things
      const stem = d.name.slice(0, -LOOK_FILE_END.length)
      if (d.isSymbolicLink()) ignored.push(`${d.name}: a link; looks are never read through links`)
      else if (!d.isFile()) ignored.push(`${d.name}: not a plain file`)
      else if (!LOOK_STEM.test(stem)) ignored.push(`${d.name}: rename it to lowercase letters, digits and dashes, or add it with Import…`)
      else stems.push(stem)
    }
    if (stems.length > MAX_LOOK_FILES) ignored.push(`${stems.length - MAX_LOOK_FILES} more look files: only the first ${MAX_LOOK_FILES} are read`)
    const yours = stems.slice(0, MAX_LOOK_FILES).map((stem) => this.mine(dir, stem))
    return { looks: [...shipped, ...yours.sort((a, b) => a.name.localeCompare(b.name))], ignored }
  }

  // One look by id. Throws when there is none (or the id is not one).
  get(id: string): LookEntry {
    if (typeof id !== 'string' || !LOOK_ID.test(id)) throw new Error(`"${String(id).slice(0, 80)}" is not a look`)
    const stem = id.slice(id.indexOf(':') + 1)
    if (id.startsWith('builtin:')) {
      const b = this.builtins.find((x) => x.stem === stem)
      if (!b) throw new Error(`This app has no look called ${stem}`)
      return this.builtin(b)
    }
    const dir = this.folder()
    const path = dir ? lookPath(dir, stem) : null
    if (!path || !lstatSync(path, { throwIfNoEntry: false })) throw new Error(`There is no look ${stem} in the looks folder`)
    return this.mine(dir!, stem)
  }

  check(text: string): LookCheck {
    return checkLook(this.house(), typeof text === 'string' ? text : '')
  }

  // Saves a look given as text, when it passes the check. Returns the saved entry, or the check with its reasons.
  add(text: string): LookEntry | LookCheck {
    const check = this.check(text)
    if (!check.ok || !check.look) return check
    if (this.folder() === null) mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const base = slug(check.look.name) || 'look'
    let stem = base
    for (let n = 2; lstatSync(lookPath(this.dir, stem), { throwIfNoEntry: false }); n++) {
      if (n > 999) throw new Error(`There are too many looks called ${check.look.name}`)
      stem = `${base}-${n}`
    }
    // Written whole under another name, then renamed: a half-written look is never listed.
    const path = lookPath(this.dir, stem)
    const tmp = join(this.dir, `.${stem}.${process.pid}.tmp`)
    writeFileSync(tmp, lookText(check.look), { mode: 0o600, flag: 'wx' })
    renameSync(tmp, path)
    return this.mine(this.dir, stem)
  }

  // Deletes one of your looks. The looks the app ships cannot be removed.
  remove(id: string): void {
    if (typeof id !== 'string' || !LOOK_ID.test(id)) throw new Error(`"${String(id).slice(0, 80)}" is not a look`)
    if (id.startsWith('builtin:')) throw new Error('This look comes with the app and cannot be removed')
    const dir = this.folder()
    if (!dir) throw new Error('There is no looks folder yet')
    unlinkSync(lookPath(dir, id.slice('user:'.length))) // a link by that name is removed itself; its target is not touched
  }

  // The look as the text to share: written by the app from the checked look. Throws for a look whose format is wrong.
  text(id: string): string {
    const e = this.get(id)
    if (!e.look) throw new Error(`${e.name} cannot be shared: ${e.problems.join('; ')}`)
    return lookText(e.look)
  }
}
