// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { delimiter, join } from '../shared/path'
import { readFileSync, renameSync, writeFileSync } from 'fs'
import { shellQuote } from './core-installer'
import type { Settings } from './settings'

// How the app starts claude so the session follows the decision protocol (IDE/D7).
// - The user's own Claude config is never touched: everything is per session, by flag and env.
// - --plugin-dir loads resources/decision-protocol: hooks plus decide on the Bash PATH.
// - --append-system-prompt-file carries resources/protocol.md, the user's profile (IDE/D16 A) and their preferences.
// - A file, not inline text: tmux refuses a command over ~16 KB ("command too long"), and the prompt outgrew that.
// - --settings carries a status line command (setting recordClaudeUsage, default on): signoff hook statusline, which
//   records Claude Code's own cost estimate and plan limits (statusline.ts) and still shows your own status line.
//   It is the only --settings the app passes to a session; anything else for that flag is merged into this one value.
// - Read at each start, so a saved setting applies to the next session.
export type ClaudeLaunch = { args: string[]; env: Record<string, string> }

// The value of --settings for a session: inline JSON. The command is the plugin's own signoff launcher, by its full
// path (the status line runs outside the plugin, so there is no CLAUDE_PLUGIN_ROOT to name it by).
// Windows: by name (protocolLaunch puts its folder on PATH), because Claude Code runs it in Git Bash or, without Git, in
// PowerShell, and the two quote a path differently.
export const sessionSettings = (resources: string): string =>
  JSON.stringify({ statusLine: { type: 'command', command: process.platform === 'win32' ? 'signoff hook statusline' : `${shellQuote(join(resources, 'decision-protocol', 'bin', 'signoff'))} hook statusline` } })

// addDirs: nearby folders whose skills should load at start (skilldirs.ts), each passed as --add-dir.
// The rules a session gets: the protocol, the user's profile, the ticket rule and their preferences.
// - Sessions the app starts get them as a system prompt; sessions in your own terminal, from the startup hook.
export function protocolParts(resources: string, settings: Settings): string[] {
  return [
    readFileSync(join(resources, 'protocol.md'), 'utf8'),
    readFileSync(join(resources, 'profiles', `${settings.profile}.md`), 'utf8'),
    // Setting askTicket (default on): with no ticket, Claude asks whether to create one instead of inventing a key.
    ...(settings.askTicket ? [readFileSync(join(resources, 'tickets-ask.md'), 'utf8')] : []),
    ...(settings.preferences.trim() ? [`## The user's preferences\n${settings.preferences.trim()}\n`] : [])
  ]
}

// promptFile: where the joined prompt is written; rewritten at each start.
export function protocolLaunch(p: { resources: string; db: string; settings: Settings; promptFile: string; addDirs?: string[] }): ClaudeLaunch {
  writePrompt(p.promptFile, protocolParts(p.resources, p.settings).join('\n'))
  return {
    args: [
      '--plugin-dir', join(p.resources, 'decision-protocol'), '--append-system-prompt-file', p.promptFile, ...(p.addDirs ?? []).flatMap((d) => ['--add-dir', d]),
      ...(p.settings.recordClaudeUsage ? ['--settings', sessionSettings(p.resources)] : [])
    ],
    // DECISION_IDE_APP: marks sessions the app started, so the global terminal hooks (--terminal) stay out of them.
    // DECISION_IDE_DB: where the app's data folder is; the signoff command finds the app's socket beside it.
    // No Node and no CLI path any more (SIGNOFF-61): a session cannot run the app's binary as Node.
    // Windows: signoff on PATH for the status line, and for Claude's PowerShell tool.
    env: { DECISION_IDE_DB: p.db, DECISION_IDE_APP: '1', ...(process.platform === 'win32' ? { PATH: `${join(p.resources, 'decision-protocol', 'bin')}${delimiter}${process.env.PATH ?? ''}` } : {}) }
  }
}

// Written whole, then renamed: a session starting at the same moment never reads half a file.
function writePrompt(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, text, { mode: 0o600 })
  renameSync(tmp, file)
}
