// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Claude Code's permission modes as the app names them (chat footer, Settings). Same values as main/security-rules.ts.
export const MODES = [['default', 'Manual'], ['acceptEdits', 'Accept edits'], ['plan', 'Plan'], ['auto', 'Auto']] as const
// What each means for you, in the Claude asks menu.
export const MODE_SAYS: Record<string, string> = {
  default: 'Claude Code asks before each edit and command.',
  acceptEdits: 'Edits files without asking; still asks before commands.',
  plan: 'Only reads and plans; changes nothing.',
  auto: 'Works without asking for each step.'
}
// Simple: the chat box shows the mode only when it is one you would not expect; the Claude asks menu always has it.
export const modeStandsOut = (mode: string | null | undefined): boolean => mode === 'plan' || mode === 'acceptEdits'
export type Mode = (typeof MODES)[number][0]
