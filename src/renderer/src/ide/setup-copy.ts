// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// First-run Setup: what the session engine step says while tmux is missing (main/setup.ts tmuxInstall runs it).
// why: what it is for. steps: what Install does, in the order it happens. The dependency itself is unchanged.
export type SetupNote = { why: string; steps: string[] }
const WHY = 'tmux is a small free tool that keeps each chat running, so the app and a Terminal window can share it. Chats cannot start without it.'

// Everything Setup asks for is there: it does not open by itself, and its button says Start.
type Ok = { ok: boolean }
export const setupDone = (s: { claude: Ok; auth: Ok; firstQuestions: Ok; git: Ok; tmux: Ok }): boolean =>
  s.claude.ok && s.auth.ok && s.firstQuestions.ok && s.git.ok && s.tmux.ok

export const FIRST_QUESTIONS_NOTE: SetupNote = {
  why: 'The first time it runs, Claude Code asks a few things, such as its colours. Answer them here once, so your first chat starts without them.',
  steps: [
    'Claude Code opens in the terminal below. Pick an answer with the arrow keys and Return.',
    'It may ask whether you trust the folder it is in. That is an empty one made by Signoff AI, not your project.',
    'When its message box appears, type /exit and press Return.'
  ]
}

export function tmuxNote(platform: string | undefined, brew: boolean): SetupNote {
  if (platform !== 'darwin') return { why: WHY, steps: ['Install it with your system\'s own installer. Ubuntu or Debian: sudo apt install tmux. Fedora: sudo dnf install tmux. Arch: sudo pacman -S tmux.', 'Then press Check again. How to install opens the guide for other systems.'] }
  if (brew) return { why: WHY, steps: ['Install runs one command in the terminal below: brew install tmux', 'This step ticks by itself when it finishes.'] }
  return { why: WHY, steps: [
    'Install first sets up Homebrew, the usual way to install tools on a Mac. It runs in the terminal below.',
    'The terminal asks for your Mac password. Nothing shows while you type; that is normal. Press Return after it. The password goes to macOS, not to this app.',
    'Homebrew then installs tmux. The whole step takes a few minutes and ticks by itself when it finishes.'
  ] }
}
