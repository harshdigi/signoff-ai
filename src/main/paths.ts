// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { app } from 'electron'
import { homedir } from 'os'
import { join } from 'path'
import { programName } from '../shared/system-paths'
import type { OwnHostAt } from './integration'
import type { HostKind } from './settings'

// Where the app's runnable files are. In a packaged app they sit outside the asar archive
// (electron-builder asarUnpack), because Claude Code runs them as ordinary files.
export function appFiles(): { resources: string; cli: string } {
  const base = app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked') : app.getAppPath()
  return { resources: join(base, 'resources'), cli: join(base, 'out/cli/decide.cjs') }
}

// One data folder for dev and packaged builds (~/Library/Application Support/decision-ide on macOS),
// so renaming the app ("Signoff AI") does not start an empty board. decide uses the same folder.
// Development only: SIGNOFF_USER_DATA points a dev run at another data folder (demo data for screenshots, tests).
// Installed builds ignore it, so the shipped app always uses the folder above.
export function pinUserData(): void {
  const dev = !app.isPackaged ? process.env.SIGNOFF_USER_DATA : undefined
  app.setPath('userData', dev || join(app.getPath('appData'), 'decision-ide'))
}

// The signoff command: a small client of this running app (native/cli/signoff-cli.c, built by scripts/build-cli.mjs).
// It sits in the plugin's bin folder, beside the signoff and decide launchers Claude sessions run.
export const cliClient = (resources: string): string => join(resources, 'decision-protocol/bin', programName('signoff-cli'))

// Signoff's own session host (native/host/signoff-host.c, built by scripts/build-cli.mjs), and the folder its sessions'
// sockets are in. Not the data folder: a socket's whole path may be 103 characters at most, and that folder's is long.
// A development run with its own data folder keeps its sessions there, apart from the installed app's.
export const hostProgram = (resources: string): string => join(resources, 'host', programName('signoff-host'))
export const hostFolder = (): string => (!app.isPackaged && process.env.SIGNOFF_USER_DATA ? join(process.env.SIGNOFF_USER_DATA, 'host') : join(homedir(), '.signoff/host'))
// For the claude wrapper in your shell (integration.ts): the own host when new sessions run there, else null (tmux).
export const ownHostAt = (resources: string, kind: HostKind): OwnHostAt | null => (kind === 'own' ? { program: hostProgram(resources), dir: hostFolder() } : null)
