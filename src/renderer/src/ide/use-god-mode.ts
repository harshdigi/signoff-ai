// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import { errText } from './types'

// God mode beta (SIGNOFF-51) for one session: whether the beta is on in Settings, and this session's choice.
// - Read again when Settings are saved (the beta may have been switched there).
// - null: not read yet; the switch and the Map β tab stay hidden until it is.
export type GodMode = { beta: boolean; on: boolean }
export function useGodMode(session: string | null): { mode: GodMode | null; set: (on: boolean) => void; err: string | null } {
  const [mode, setMode] = useState<GodMode | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!session) return
    let gone = false
    const read = (): void => { window.api.map.godMode(session).then((m) => { if (!gone) { setMode(m); setErr(null) } }, (e: unknown) => { if (!gone) setErr(errText(e)) }) }
    read()
    window.addEventListener('settings-saved', read)
    return () => { gone = true; window.removeEventListener('settings-saved', read) }
  }, [session])
  const set = (on: boolean): void => {
    if (!session) return
    setErr(null)
    window.api.map.setGodMode(session, on).then(() => setMode((m) => (m ? { ...m, on } : m)), (e: unknown) => setErr(errText(e)))
  }
  return { mode: session ? mode : null, set, err }
}
