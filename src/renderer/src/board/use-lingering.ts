// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import { leftOpen, LINGER_MS } from './sign-off'

// The ids of cards that just left a waiting list (sign-off.ts LINGER_MS): the list keeps showing them, stamped,
// for a moment. The caller still checks each is settled and its own (a set-aside card is not signed).
export function useLingering(open: readonly string[]): readonly string[] {
  const key = open.join('\n')
  const [seen, setSeen] = useState({ key, ids: open })
  const [kept, setKept] = useState<readonly string[]>([])
  // Adjusted while rendering (React's pattern for state derived from props): no clock is read here.
  if (seen.key !== key) {
    const gone = leftOpen(seen.ids, open)
    setSeen({ key, ids: open })
    if (gone.length) setKept([...kept.filter((id) => !gone.includes(id) && !open.includes(id)), ...gone])
  }
  useEffect(() => {
    if (!kept.length) return
    const t = setTimeout(() => setKept([]), LINGER_MS)
    return () => clearTimeout(t)
  }, [kept])
  return kept
}
