// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// How far the app is with reading PATH from your login shell (main/shell-env.ts).
// - reading: what starts a program waits. slow: nothing waits any more, but the shell has not answered yet.
export type ShellPathState = 'reading' | 'slow' | 'known'

// What the window says meanwhile (SIGNOFF-81); null: nothing to say. checking: Setup is looking at Claude Code and git.
export function settingUpText(shell: ShellPathState, checking: boolean): string | null {
  if (shell === 'slow') return 'Your terminal profile is slow to start. Still looking for Claude Code and git…'
  return shell === 'reading' || checking ? 'Setting up: looking for Claude Code and git on this computer…' : null
}
