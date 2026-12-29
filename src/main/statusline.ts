// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { sessionCostOf, type Transcripts } from './cost-facts'
import { getSettings } from './settings'
import type { Store } from './store'
import { recordUsage, type NotRecorded } from './usage-facts'
import { statusLineWords } from '../shared/session-cost'

// The app's end of signoff hook statusline (SIGNOFF-62/D4): Claude Code runs that command as the status line of
// every session the app starts (protocol.ts), with its own numbers as JSON on stdin.
// - Records the reading (usage-facts.ts), then answers with the app's own line: the session's chip, in words.
// - The command itself (native/cli/signoff-cli.c) prints your own status line when you have one, and this line
//   otherwise. It runs your command; the app never does.
// - Recording switched off in Settings: sessions started since have no such status line. One started before still
//   runs it until it is restarted; its readings are not recorded, and its line says why.
// - Never fails the terminal: whatever goes wrong here ends as a plain line.
const NOT_RECORDED_LINES: Record<NotRecorded, string> = {
  'not a reading': 'Signoff AI: cost not recorded (the status line data could not be read)',
  'not on the board': 'Signoff AI: cost not recorded (this session is not on the board)'
}
export const COULD_NOT_READ_LINE = 'Signoff AI: time and cost could not be read'
export const RECORDING_OFF_LINE = 'Signoff AI: recording cost and plan use is off in Settings'

// startedAs: the session the app started the terminal as (DECISION_IDE_SESSION), or null.
export async function ownStatusLine(db: Store, transcripts: Transcripts, startedAs: string | null, stdin: string, atMs: number, log: (line: string) => void): Promise<string> {
  try {
    if (!getSettings(db).recordClaudeUsage) return RECORDING_OFF_LINE
    const recorded = recordUsage(db, startedAs, stdin, atMs, log)
    if ('not' in recorded) return NOT_RECORDED_LINES[recorded.not]
    return statusLineWords(await sessionCostOf(db, recorded.session, transcripts))
  } catch (e) {
    log(`status line: ${(e as Error).message}`)
    return COULD_NOT_READ_LINE
  }
}
