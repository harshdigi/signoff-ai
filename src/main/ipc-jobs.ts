// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { ipcMain } from 'electron'
import { stopJob } from '../shared/jobs'
import { watchJobs, type JobWatchDeps } from './job-watch'
import type { Store } from './store'

// Factory jobs for the window (SIGNOFF-62, step 3): the job chip asks where a session's job stands; you can stop one.
// The watch (job-watch.ts) looks at running jobs whenever the store changes.
export function registerJobsIpc(db: Store, deps: JobWatchDeps): () => void {
  const watch = watchJobs(db, deps)
  ipcMain.handle('job:get', (_e, session: string) => watch.strip(session))
  ipcMain.handle('job:stop', (_e, id: string) => stopJob(db, id, 'user', 'stopped by you in the app'))
  return watch.stop
}
