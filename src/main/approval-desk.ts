// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { answerApproval, getApproval, leaveToTerminal, requestApproval, type Answer, type Approval } from '../shared/approvals'
import type { Signer } from './signer'
import type { Store } from './store'

// Permission prompts, handled in the main process only (SIGNOFF-61, finding H5): it files the prompt, signs your
// answer, and hands back nothing but an answer it signed. Used by the permission hook (through the app's socket) and
// by Antigravity sessions.
const POLL_MS = 250

export class ApprovalDesk {
  constructor(private db: Store, private signer: Signer, private log: (line: string) => void) {}

  // Files the prompt. An earlier "allow for this chat" that you signed answers it at once, and that answer is signed too.
  request(session: string, tool: string, input: Record<string, unknown>, toolUseId: string | undefined): Approval {
    return this.db.transaction(() => {
      const a = requestApproval(this.db, session, tool, input, toolUseId, (earlier) => this.signer.signed(this.db, 'approval', earlier.id))
      if (a.status === 'allowed') this.signer.sign(this.db, 'approval', a.id, 'standing')
      return a
    })()
  }

  // Your answer from the window: saved and signed together.
  answer(id: string, ans: Answer): Approval {
    return this.db.transaction(() => {
      const a = answerApproval(this.db, id, ans)
      this.signer.sign(this.db, 'approval', id, 'window')
      return a
    })()
  }

  // The prompt as it stands. An answer the app did not sign is not an answer: the prompt is put back to waiting, so
  // its card shows again and you can still answer it.
  read(id: string): Approval {
    const a = getApproval(this.db, id)
    if (!['allowed', 'denied'].includes(a.status) || this.signer.signed(this.db, 'approval', id)) return a
    this.db.prepare("UPDATE approvals SET status = 'pending', scope = NULL, result = NULL, answered_at = NULL WHERE id = ?").run(id)
    this.log(`ignored an answer to permission prompt ${id} (${a.tool_name}) that was not made in the app`)
    return getApproval(this.db, id)
  }

  // Waits for your answer. Ends when it is answered, when `until` (a time in ms) passes, or when `alive` says the
  // asker is gone; a prompt still waiting then goes to the terminal. until null: no time limit.
  async wait(first: Approval, until: number | null, alive: () => boolean): Promise<Approval> {
    let a = this.read(first.id)
    while (a.status === 'pending' && (until === null || Date.now() < until) && alive()) {
      await new Promise((r) => setTimeout(r, POLL_MS))
      a = this.read(a.id)
    }
    return a.status === 'pending' ? leaveToTerminal(this.db, a.id) : a
  }
}
