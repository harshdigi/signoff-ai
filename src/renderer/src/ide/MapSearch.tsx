// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { keys } from './platform'
import { useEffect, useMemo, useState } from 'react'
import { errText } from './types'
import { localSearch, MIN_QUERY, type DocHit, type SearchHit, type SearchModel } from './map-search'
import type { ProductModel } from './product-view'

// Map β's search box (SIGNOFF-51): compact in the top bar, results in a dropdown under it.
// - Typing searches the loaded map at once, and the flow docs (main) after a short pause. No tokens.
// - The last row asks Claude (one run, the user's tokens); a note says so until the first ask.
const DOCS_WAIT_MS = 200
const NOTED_KEY = 'map-ask:noted'
const KIND_TAG: Record<SearchHit['kind'], string> = { place: 'PLACE', route: 'ROUTE', state: 'STATE', file: 'FILE', doc: 'DOC' }
function noted(): boolean {
  try { return localStorage.getItem(NOTED_KEY) === '1' } catch { return false }
}

type Props = {
  model: ProductModel; repo: string; inputRef: React.RefObject<HTMLInputElement | null>; asking: boolean
  go: (target: NonNullable<SearchHit['target']>) => void; ask: (question: string, model: SearchModel) => void; onError: (text: string) => void
}
export default function MapSearch({ model, repo, inputRef, asking, go, ask, onError }: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [opus, setOpus] = useState(false)
  const [open, setOpen] = useState(false)
  const [docs, setDocs] = useState<{ query: string; hits: DocHit[] }>({ query: '', hits: [] })
  const [at, setAt] = useState(0)
  const [seenNote, setSeenNote] = useState(noted)
  useEffect(() => {
    const q = query.trim()
    if (q.length < MIN_QUERY) return
    const t = setTimeout(() => {
      window.api.map.searchDocs(repo, q).then((hits: DocHit[]) => setDocs({ query: q, hits }), (e: unknown) => onError(`Flow docs search: ${errText(e)}`))
    }, DOCS_WAIT_MS)
    return () => clearTimeout(t)
  }, [query, repo]) // eslint-disable-line react-hooks/exhaustive-deps -- onError changes every render
  const hits = useMemo(() => localSearch(model, query, docs.query === query.trim() ? docs.hits : []), [model, query, docs])
  const rows = hits.length + (query.trim().length >= MIN_QUERY ? 1 : 0) // the last row: Ask Claude
  const cur = Math.min(at, rows - 1)
  const pick = (i: number): void => {
    if (i < hits.length) {
      const t = hits[i].target
      if (!t) return
      go(t)
    } else {
      if (asking) return
      try { localStorage.setItem(NOTED_KEY, '1') } catch { /* the note shows again next time */ }
      setSeenNote(true)
      ask(query.trim(), opus ? 'opus' : 'sonnet')
      setOpus(false)
    }
    setOpen(false)
    inputRef.current?.blur()
  }
  const key = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(rows - 1, cur + 1)) }
    if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(0, cur - 1)) }
    if (e.key === 'Enter' && rows) { e.preventDefault(); pick(cur) }
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); inputRef.current?.blur() }
  }
  return (
    <span className="map-search">
      <input ref={inputRef} type="search" placeholder={keys('Search the map (⌘K)')} aria-label="Search the map" value={query}
        onChange={(e) => { setQuery(e.target.value); setAt(0); setOpen(true) }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} onKeyDown={key} />
      {open && rows > 0 && (
        <div className="map-search-drop" role="listbox">
          {hits.map((h, i) => (
            <button key={`${h.kind}:${h.label}:${h.detail}`} role="option" aria-selected={i === cur} className={`map-search-row${i === cur ? ' on' : ''}`} disabled={!h.target}
              title={h.target ? h.detail : `${h.detail} · no place on the map for it`} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(i)}>
              <span className={`map-tag k-${h.kind}`}>{KIND_TAG[h.kind]}</span><span className="name">{h.label}</span><span className="meta">{h.detail}</span>
            </button>
          ))}
          <button role="option" aria-selected={cur === hits.length} className={`map-search-row ask${cur === hits.length ? ' on' : ''}`} disabled={asking} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(hits.length)}>
            <span className="map-tag">ASK</span><span className="name">{asking ? 'Claude is answering…' : `Ask Claude${opus ? ' (Opus)' : ''}: “${query.trim()}”`}</span>
          </button>
          <label className="meta map-search-note" onMouseDown={(e) => e.preventDefault()} title="Opus is slower and costs more; Sonnet answers by default">
            <input type="checkbox" checked={opus} onChange={(e) => setOpus(e.target.checked)} /> Opus for this question
          </label>
          {!seenNote && <div className="meta map-search-note">Ask Claude runs Claude Code with your login and tokens: one run per question with no tools (the matching places, docs and code lines are picked locally first), stored and reused until the code (HEAD) or the map changes.</div>}
        </div>
      )}
    </span>
  )
}
