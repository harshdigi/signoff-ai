// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import type { RefCheck } from '../../../shared/visual-blocks'
import { errText } from '../ide/types'
import { openCode } from '../ide/code-ref'

// The app's check of the file:line a block cites (main/visual-refs.ts), asked once per block.
// - null while it is being checked: the ref shows as text, with no tag yet.
// - The check itself fails (the folder closed, an IPC error): every ref is "Not checked" with the reason, and none opens.
export type RefItem = { ref: string; label?: string | null }
export function useRefs(session: string | null, items: RefItem[]): RefCheck[] | null {
  const key = JSON.stringify([session, items])
  const [got, setGot] = useState<{ key: string; checks: RefCheck[] } | null>(null)
  useEffect(() => {
    if (!items.length) return
    let live = true
    window.api.visuals.refs(session, items).then(
      (checks) => live && setGot({ key, checks }),
      (e: unknown) => live && setGot({ key, checks: items.map(() => ({ state: 'missing', why: errText(e) })) })
    )
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key stands for session and items
  }, [key])
  return got?.key === key ? got.checks : null
}

// Only a ref the app found inside the allowed roots opens.
export const canOpen = (c: RefCheck | null | undefined): c is Extract<RefCheck, { root: string }> => !!c && (c.state === 'verified' || c.state === 'unchecked')
export const openRef = (c: RefCheck | null | undefined): void => { if (canOpen(c)) openCode({ root: c.root, path: c.path, line: c.line }) }
