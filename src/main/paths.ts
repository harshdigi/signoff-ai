// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { app } from 'electron'
import { join } from 'path'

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
export const cliClient = (resources: string): string => join(resources, 'decision-protocol/bin/signoff-cli')
