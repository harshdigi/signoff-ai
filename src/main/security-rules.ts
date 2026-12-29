// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Hard security rules, as plain functions (tested in __tests__/security-rules.test.ts; applied in security.ts).
// They hold even if something inside the window goes wrong: a link in Claude's reply, a file shown in review.

// The app's own page: its file under out/renderer in a build, or the dev server while developing. Nothing else may
// load in the window or talk to the main process.
export function isAppUrl(url: string | undefined, app: { rendererDir: string; devUrl?: string | null }): boolean {
  if (!url) return false
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol === 'file:') {
    const dir = app.rendererDir.replace(/\/+$/, '') + '/'
    return decodeURIComponent(u.pathname).startsWith(dir)
  }
  if (app.devUrl) {
    try {
      return u.origin === new URL(app.devUrl).origin
    } catch {
      return false
    }
  }
  return false
}

// A sealed frame (an add-on's, or a live visual's: both are served on one scheme) keeps the one page it was made with.
// - Its first load is let through: the frame is not on the scheme yet.
// - After that nothing may navigate it, wherever to and whoever asks: its own page, another frame, the window.
//   So a live visual cannot send its frame to an add-on's address, and no request for that address is ever made.
// - The main frame is not this rule's: isAppUrl guards it.
// - frameUrl null: the frame could not be named. Counted as leaving, so it is refused rather than guessed.
export function isSealedFrameLeaving(nav: { isMainFrame: boolean; frameUrl: string | null }, sealedScheme: string): boolean {
  if (nav.isMainFrame) return false
  if (nav.frameUrl === null) return true
  return nav.frameUrl.toLowerCase().startsWith(`${sealedScheme.toLowerCase()}:`)
}

// Links leave the app only for the web and email. file:, app handlers (vscode:, x-apple...:), javascript: and the
// app's own decision-ide: links are refused, so a link in a reply can neither open a local file nor start a program.
export function externalAllowed(url: string): boolean {
  try {
    return ['https:', 'http:', 'mailto:'].includes(new URL(url).protocol)
  } catch {
    return false
  }
}

// What the window may ask the OS for: writing to the clipboard (Copy buttons). Camera, microphone, location,
// notifications, screen capture and the rest are denied.
export const allowedPermission = (permission: string): boolean => permission === 'clipboard-sanitized-write'

// How Claude may be started: only the four normal permission modes, never a flag that skips permission checks.
export const SAFE_MODES = ['default', 'acceptEdits', 'plan', 'auto'] as const
// - Both spellings count: "--flag value" and "--flag=value". Every --permission-mode is checked, not only the first.
const BANNED_ARGS = /^--(dangerously-skip-permissions|allow-dangerously-skip-permissions)(=.*)?$/
const MODE_FLAG = '--permission-mode'
export function checkClaudeArgs(args: string[]): void {
  const bad = args.find((a) => BANNED_ARGS.test(a))
  if (bad) throw new Error(`refused to start claude with ${bad}: Signoff AI never skips permission checks`)
  args.forEach((a, i) => {
    const mode = a === MODE_FLAG ? args[i + 1] ?? '' : a.startsWith(`${MODE_FLAG}=`) ? a.slice(MODE_FLAG.length + 1) : null
    if (mode !== null && !(SAFE_MODES as readonly string[]).includes(mode)) throw new Error(`refused to start claude in permission mode ${mode}`)
  })
}

// What the window may add when it opens a claude terminal: which conversation, and nothing else.
// - Flags that change what claude may do (--settings, --mcp-config, --allowedTools, -p ...) are refused: the app's own
//   flags (protocol.ts, chat.ts) carry those.
const WINDOW_FLAGS = ['--session-id', '--resume']
const CONVERSATION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
export function windowClaudeArgs(args: unknown): string[] {
  if (args === undefined) return []
  if (!Array.isArray(args) || !args.every((a): a is string => typeof a === 'string')) throw new Error('claude arguments must be a list of words')
  const only = `the window may only pass ${WINDOW_FLAGS.join(' or ')} with an id`
  for (let i = 0; i < args.length; i += 2) {
    if (!WINDOW_FLAGS.includes(args[i])) throw new Error(`refused claude argument ${args[i]}: ${only}`)
    if (!CONVERSATION_ID.test(args[i + 1] ?? '')) throw new Error(`refused ${args[i]} ${args[i + 1] ?? ''}: not a conversation id`)
  }
  return args
}
