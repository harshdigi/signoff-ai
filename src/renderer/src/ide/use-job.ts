// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useState } from 'react'
import type { BoardState, Session } from '../board/types'
import { pollWhileShown } from './hooks'
import { jobInputs, type JobStrip } from './job-view'
import { errText } from './types'

// The session's factory job, live with the board (the same pattern as use-result.ts).
// - Asked again when the board's part of it changes, and when a chat starts or stops (paused or not).
// - The gate and the findings are not on the board: asked again every JOB_POLL_MS while the window shows.
export const JOB_POLL_MS = 60_000
export function useJob(s: Session, b: BoardState): { job: JobStrip | null; error: string | null; reload: () => void } {
  const [got, setGot] = useState<{ session: string; job: JobStrip | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inputs = jobInputs(b, s)
  const load = useCallback(() => {
    window.api.job.get(s.id).then((job: JobStrip | null) => { setGot({ session: s.id, job }); setError(null) }, (e: unknown) => setError(errText(e)))
  }, [s.id])
  useEffect(() => { load() }, [load, inputs])
  useEffect(() => pollWhileShown(load, JOB_POLL_MS, 'Factory job'), [load])
  useEffect(() => window.api.chat.onStatus(() => load()), [load])
  // A job loaded for another session is not shown.
  return { job: got?.session === s.id ? got.job : null, error, reload: load }
}
