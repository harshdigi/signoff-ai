// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Something ran the app's binary as plain Node (ELECTRON_RUN_AS_NODE): a launcher or hook written before SIGNOFF-61,
// when the signoff command ran that way (the Terminal integration launcher in ~/.local/bin, until this app's first
// start rewrites it). That switch is off in the packaged app, so Electron starts the whole app instead, once per
// hook. Seen at the very start of main: the app ends at once, without a window, and touches nothing.
// - A hook (decide.cjs hook ..., hook-activity.cjs <Event>) ends quietly with 0: it must not fail or block a turn.
// - Any other command ends with 1 and says what to do, so a session does not take silence for "posted".
// - Packaged builds only: a development run uses Electron's own binary, where the switch still works.
export const OLD_LAUNCHER = 'signoff: this command still points at an older Signoff AI. Open Signoff AI once (it updates the launcher), then run it again.'
export function calledAsNode(env: NodeJS.ProcessEnv, packaged: boolean, argv: string[]): { code: number; say: string | null } | null {
  if (!packaged || !env.ELECTRON_RUN_AS_NODE) return null
  const hook = argv.includes('hook') || argv.some((a) => a.endsWith('hook-activity.cjs'))
  return hook ? { code: 0, say: null } : { code: 1, say: OLD_LAUNCHER }
}
