// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'

// Per-line coloured HTML for these lines, or null (not ready, no language, or failed).
// The colouring code is in the editor's chunk: the first coloured block loads it.
export function useColoredLines(lines: string[], language: string | null): string[] | null {
  const code = lines.join('\n')
  const [done, setDone] = useState<{ key: string; html: string[] } | null>(null)
  const key = `${language}\u0000${code}`
  useEffect(() => {
    if (!language || !code) return
    let live = true
    const dark = matchMedia('(prefers-color-scheme: dark)').matches
    import('./monaco').then((m) => m.colorizeLines(code, language, dark)).then((html) => live && setDone({ key, html }), (e: unknown) => {
      console.warn('code colouring failed; the block stays one colour', e)
      if (live) setDone(null)
    })
    return () => { live = false }
  }, [key, code, language])
  return done && done.key === key ? done.html : null
}
