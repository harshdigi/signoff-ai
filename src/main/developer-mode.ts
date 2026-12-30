// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join, slashed } from '../shared/path'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { isInside } from '../shared/system-paths'
import type { DeveloperState } from '../shared/developer-state'

// Developer tools (SIGNOFF-60): add-ons, their language servers, Customize Signoff and your own build of the app.
// - Off by default. The main process enforces it; the window only hides what is off.
// - Kept in its own file in the data folder, not in board.db: sessions and add-ons write the board, never this file.
// - Read once at start. A change to the file while the app runs does nothing until the next start.
// - Written only by the main process, after you agreed in a macOS dialog (index.ts).
// - An install that already had add-ons or its own copy of the app starts with the switch on, once (migrated).
// Limit: a program running as you can still write this file; it then applies at the next start.
export const DEVELOPER_FILE = 'developer-tools.json'
// The app's own language help (language-servers.ts) is not behind this switch: it is for everyone.
export const DEVELOPER_OFF = 'Developer tools are off. Turn them on in Settings to use add-ons and your own builds.'

export type { DeveloperState }
type DeveloperRecord = DeveloperState & { changedAt: string }

export const developerFile = (dataDir: string): string => join(dataDir, DEVELOPER_FILE)

// The record on disk; null when there is none yet. A file that cannot be read counts as off.
function readRecord(file: string): DeveloperRecord | null {
  if (!existsSync(file)) return null
  try {
    const r = JSON.parse(readFileSync(file, 'utf8')) as Partial<DeveloperRecord>
    return { on: r.on === true, migrated: r.migrated === true, changedAt: typeof r.changedAt === 'string' ? r.changedAt : '' }
  } catch (e) {
    console.error(`developer tools: ${file} cannot be read, so they stay off:`, (e as Error).message)
    return { on: false, migrated: false, changedAt: '' }
  }
}

// For signoff addon / signoff core: what the file says now. The app itself uses DeveloperSwitch.
export const developerOn = (dataDir: string): boolean => readRecord(developerFile(dataDir))?.on === true

export class DeveloperSwitch {
  private record: DeveloperRecord

  // hadDeveloperWork: asked only when there is no file yet (the first start with this switch).
  constructor(private file: string, hadDeveloperWork: () => boolean, private now: () => Date = () => new Date()) {
    const kept = readRecord(file)
    if (kept) {
      this.record = kept
      return
    }
    const had = hadDeveloperWork()
    this.record = this.write({ on: had, migrated: had })
  }

  on(): boolean {
    return this.record.on
  }

  state(): DeveloperState {
    return { on: this.record.on, migrated: this.record.migrated }
  }

  // Throws for a call that needs developer tools while they are off.
  require(): void {
    if (!this.record.on) throw new Error(DEVELOPER_OFF)
  }

  // Your own choice (after the dialog), so no longer "migrated".
  set(on: boolean): DeveloperState {
    this.record = this.write({ on, migrated: false })
    return this.state()
  }

  // Written whole, then renamed: a start at the same moment never reads half a file.
  private write(s: DeveloperState): DeveloperRecord {
    const record = { ...s, changedAt: this.now().toISOString() }
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 })
    renameSync(tmp, this.file)
    return record
  }
}

// What gated handlers need of the switch.
export type DeveloperGate = Pick<DeveloperSwitch, 'on' | 'require'>

// A Claude session in a folder only developer tools use (the add-ons folder, your copy of the app) is refused while
// they are off: that is the Customize Signoff session.
export function requireDeveloperFor(sw: DeveloperGate, developerFolders: string[], cwd: string): void {
  if (!sw.on() && developerFolders.some((d) => slashed(cwd) === slashed(d) || isInside(d, cwd))) throw new Error(`Customize Signoff works in ${cwd} and needs developer tools. Turn them on in Settings.`)
}

// The one way the switch changes: you are asked first (confirm), and nothing is written unless you agree.
export async function askToSetDeveloper(sw: DeveloperSwitch, on: boolean, confirm: (on: boolean) => Promise<boolean>): Promise<{ state: DeveloperState; changed: boolean }> {
  if (on === sw.on() || !(await confirm(on))) return { state: sw.state(), changed: false }
  return { state: sw.set(on), changed: true }
}

// The words of the macOS dialog, for each direction.
export function developerQuestion(on: boolean): { message: string; detail: string; yes: string } {
  return on
    ? {
        message: 'Turn on developer tools?',
        detail: 'Add-ons, their language servers and your own builds of the app run code on this computer with everything Signoff AI can do: your files, your terminals, and answering Claude\'s permission requests for you. Turn this on only for code you wrote or have read.',
        yes: 'Turn on'
      }
    : {
        message: 'Turn off developer tools?',
        detail: 'Add-ons stop loading, their language servers stop, and builds of your own copy of the app are ignored. Your add-ons stay on disk. To be sure nothing of a running add-on is left in the window, quit and reopen Signoff AI.',
        yes: 'Turn off'
      }
}
