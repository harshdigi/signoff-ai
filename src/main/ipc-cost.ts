// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { ipcMain } from 'electron'
import { sessionCostOf, ticketCostOf, type Transcripts } from './cost-facts'
import type { Store } from './store'

// Time and cost (SIGNOFF-62 step 4): the chip on a session, and a ticket's table.
export function registerCostIpc(db: Store, transcripts: Transcripts): void {
  ipcMain.handle('cost:session', (_e, session: string) => sessionCostOf(db, session, transcripts))
  ipcMain.handle('cost:ticket', (_e, ticket: string) => ticketCostOf(db, ticket, transcripts))
}
