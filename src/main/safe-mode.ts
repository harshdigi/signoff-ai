// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFile } from 'child_process'

// Safe mode: no add-on loads. Two ways in:
// - the launch flag --safe-mode (⌘K "Restart in safe mode" relaunches with it);
// - Option held while the app starts, macOS only. Electron has no API for the keys held now, so the app asks
//   AppKit through osascript (JavaScript for Automation): NSEvent.modifierFlags. No add-on, no permission prompt.
//   If osascript fails or takes over OPTION_CHECK_MS, the answer is "not held" and the failure is logged.
export const SAFE_MODE_FLAG = '--safe-mode'
export const OPTION_CHECK_MS = 1500
const OPTION_FLAG = 0x80000 // NSEventModifierFlagOption
const READ_FLAGS = "ObjC.import('AppKit'); $.NSEvent.modifierFlags"

export const safeModeFlag = (argv: readonly string[]): boolean => argv.includes(SAFE_MODE_FLAG)

export function optionHeld(flagsOutput: string): boolean {
  const n = Number(flagsOutput.trim())
  return Number.isFinite(n) && (n & OPTION_FLAG) !== 0
}

export function checkOptionKey(platform: NodeJS.Platform): Promise<boolean> {
  if (platform !== 'darwin') return Promise.resolve(false)
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', READ_FLAGS], { timeout: OPTION_CHECK_MS }, (e, out) => {
      if (e) {
        console.error('safe mode: could not read the Option key, starting with add-ons:', e.message)
        return resolve(false)
      }
      resolve(optionHeld(out))
    })
  })
}

export const relaunchArgs = (argv: readonly string[], safe: boolean): string[] => [...argv.slice(1).filter((a) => a !== SAFE_MODE_FLAG), ...(safe ? [SAFE_MODE_FLAG] : [])]
