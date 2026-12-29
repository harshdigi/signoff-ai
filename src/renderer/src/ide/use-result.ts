// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useState } from 'react'
import type { BoardState, Session } from '../board/types'
import { pollWhileShown } from './hooks'
import { reportInputs, type ResultView } from './result-view'
import { errText } from './types'

// The session's result, live with the board.
// - Asked again when the board's part of it changes, and when a spec run ends.
// - Files changed are not on the board: asked again every RESULT_POLL_MS while the window shows.
export const RESULT_POLL_MS = 60_000
export function useResult(s: Session, b: BoardState): { view: ResultView | null; error: string | null } {
  const [got, setGot] = useState<{ session: string; view: ResultView } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inputs = reportInputs(b, s)
  const load = useCallback(() => {
    window.api.result.get(s.id).then((view: ResultView) => { setGot({ session: s.id, view }); setError(null) }, (e: unknown) => setError(errText(e)))
  }, [s.id])
  useEffect(() => { load() }, [load, inputs])
  useEffect(() => pollWhileShown(load, RESULT_POLL_MS, 'Result report'), [load])
  useEffect(() => window.api.tests.onResult(() => load()), [load])
  // A report loaded for another session is not shown.
  return { view: got?.session === s.id ? got.view : null, error }
}
