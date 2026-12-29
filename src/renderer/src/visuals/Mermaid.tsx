// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useId, useState } from 'react'
import { errText } from '../ide/types'
import { mermaidTheme, sizedSvg } from './mermaid-theme'

// The mermaid block: sequence, state, class and ER diagrams, for what the app's own blocks do not draw.
// - Mermaid is its own chunk, loaded by the first diagram.
// - securityLevel strict: no click callbacks, labels as text (htmlLabels off).
// - The result is shown as an <img>, not put in the page: whatever the SVG holds, nothing in it can run or be clicked.
// - Drawn again when the theme or the look changes.
function useRepaint(): number {
  const [n, setN] = useState(0)
  useEffect(() => {
    const bump = (): void => setN((x) => x + 1)
    const dark = matchMedia('(prefers-color-scheme: dark)')
    dark.addEventListener('change', bump)
    const look = new MutationObserver(bump) // a look sets attributes and tokens on <html>
    look.observe(document.documentElement, { attributes: true })
    return () => { dark.removeEventListener('change', bump); look.disconnect() }
  }, [])
  return n
}

export default function Mermaid({ text, fail }: { text: string; fail: (problem: string) => void }): React.JSX.Element {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const paint = useRepaint()
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      const { default: mermaid } = await import('mermaid')
      const page = getComputedStyle(document.documentElement)
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'base', themeVariables: mermaidTheme((name) => page.getPropertyValue(name)), htmlLabels: false, flowchart: { htmlLabels: false } })
      await mermaid.parse(text)
      const { svg } = await mermaid.render(`vb-mmd-${id}-${paint}`, text)
      if (live) setUrl(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(sizedSvg(svg))}`)
    })().catch((e: unknown) => live && fail(errText(e).split('\n').slice(0, 4).join(' ')))
    return () => { live = false }
  }, [text, id, paint, fail])
  if (!url) return <p className="vb-quiet vb-pad" role="status">Drawing the diagram…</p>
  return <div className="vb-scroll vb-mermaid"><img src={url} alt={`Diagram: ${text.trim().split('\n')[0]}`} /></div>
}
