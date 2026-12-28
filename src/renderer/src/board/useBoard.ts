// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useRef, useState } from 'react'
import { applyBoardDelta, moreHistory, type BoardDelta, type HistoryPage, type OlderCounts } from '../../../shared/board-delta'
import type { BoardState } from './types'

// Reviews that arrived as history: old ones, not ones just posted (add-ons are told only of new ones).
const historyReviews = new Set<string>()
export const arrivedAsHistory = (review: string): boolean => historyReviews.has(review)

// The board, kept here and brought up to date whenever main reports a change (decide or a session wrote to the store).
// - Main sends what changed since this window last asked, not the whole board (shared/board-delta.ts).
// - A new window gets the open items and the newest settled ones; older ones follow in pages, after the first screen.
// - An answer that cannot be applied, or a failed call: the next one asks for the whole board again (fresh).
export function useBoard(): { board: BoardState | null; error: string | null; refresh: () => void } {
  const [board, setBoard] = useState<BoardState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const kept = useRef<BoardState | null>(null)
  const fresh = useRef(true)
  const loadingHistory = useRef(false)
  const apply = useCallback((before: BoardState | null, d: BoardDelta<BoardState> | HistoryPage<BoardState>): boolean => {
    try {
      kept.current = applyBoardDelta(before, d)
      setBoard(kept.current)
      setError(null)
      return true
    } catch (e) {
      fresh.current = true
      setError((e as Error).message)
      return false
    }
  }, [])
  const loadHistory = useCallback(async (older: OlderCounts): Promise<void> => {
    if (loadingHistory.current) return
    loadingHistory.current = true
    try {
      while (moreHistory(older)) {
        const page: HistoryPage<BoardState> = await window.api.board.history()
        for (const r of page.reviews.upsert) historyReviews.add(r.id)
        if (!apply(kept.current, page)) return
        older = page.older
      }
    } catch (e) {
      fresh.current = true // the next refresh starts over, history included
      setError((e as Error).message)
    } finally {
      loadingHistory.current = false
    }
  }, [apply])
  const refresh = useCallback(() => {
    const wasFresh = fresh.current
    fresh.current = false
    window.api.board.sync(wasFresh).then((d: BoardDelta<BoardState>) => {
      if (apply(wasFresh ? null : kept.current, d)) void loadHistory(d.older)
    }, (e: Error) => {
      fresh.current = true
      setError(e.message)
    })
  }, [apply, loadHistory])
  useEffect(() => {
    refresh()
    return window.api.board.onChanged(refresh)
  }, [refresh])
  return { board, error, refresh }
}

// Runs a board call; returns its error text, or null.
export async function act(fn: () => Promise<unknown>, refresh: () => void): Promise<string | null> {
  try {
    await fn()
    refresh()
    return null
  } catch (e) {
    return (e as Error).message.replace(/^Error invoking remote method '[^']+': (Board)?Error: /, '')
  }
}
