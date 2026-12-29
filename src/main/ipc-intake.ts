// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { randomBytes } from 'crypto'
import { ipcMain, type BrowserWindow } from 'electron'
import { anyIntakeLabel, intakeRepos, IntakeList, saveRepoIntake, startIntakeCheck, startIntakeTicket, type GhIn, type RepoIssues } from './intake'
import type { Pipeline } from './pipeline'
import { openExternalSafely } from './security'
import type { Store } from './store'
import { sendTo } from './window-send'
import { getWorkspace, isTrusted, TRUST_FIRST } from './workspace'

// Intake (SIGNOFF-62 step 4): the list of labelled issues, its setting per repo, and Start.
// - A folder not trusted yet: nothing is listed (no git and no gh run in it) and Start says to trust it first.
// - intake:start is the only place an issue becomes a session, and only the window calls it, for your click.
// hasStartSkill: whether a start-ticket skill is in the catalog (as for Start ticket).
// Returns what stops the background check.
export function registerIntakeIpc(db: Store, pipeline: Pick<Pipeline, 'start'>, gh: GhIn, hasStartSkill: () => boolean, window: () => BrowserWindow | null): () => void {
  const list = new IntakeList(db, { gh, repos: intakeRepos })
  const open = (): string | null => {
    const f = getWorkspace(db).current
    return f && isTrusted(db, f) ? f : null
  }
  const trusted = (): string => {
    const f = open()
    if (!f) throw new Error(getWorkspace(db).current ? TRUST_FIRST : 'open a folder first')
    return f
  }
  ipcMain.handle('intake:list', async (): Promise<RepoIssues[]> => {
    const f = open()
    return f ? list.view(f) : []
  })
  ipcMain.handle('intake:refresh', () => list.refresh(trusted()))
  ipcMain.handle('intake:saveRepo', async (_e, repo: string, label: string, prefix: string) => {
    const f = trusted()
    if (!(await intakeRepos(f)).some((r) => r.repo === repo)) throw new Error(`${repo} is not a repo of the open folder`)
    saveRepoIntake(db, repo, { label, prefix })
    return list.view(f)
  })
  ipcMain.handle('intake:start', (_e, repo: string, number: number) => {
    trusted()
    return startIntakeTicket(list, pipeline, { repo, number, mark: randomBytes(8).toString('hex'), hasStartSkill: hasStartSkill() })
  })
  // The issue's page on GitHub, from the address gh gave (https only, security.ts).
  ipcMain.handle('intake:open', (_e, repo: string, number: number) => {
    const url = list.issue(repo, number).url
    if (!url) throw new Error('gh gave no address for this issue')
    openExternalSafely(url)
  })
  const check = startIntakeCheck({ folder: open, anyLabel: () => anyIntakeLabel(db), refresh: (f) => list.refresh(f), listed: () => sendTo(window(), 'intake:listed'), log: (line) => console.error(line) })
  return check.stop
}
