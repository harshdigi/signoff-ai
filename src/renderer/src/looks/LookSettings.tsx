// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useState } from 'react'
import { DEFAULT_LOOK_ID, type Look } from '../../../shared/look'
import type { CurrentLook, LookEntry, LookList } from '../../../shared/look-api'
import { effectiveTokens, type House, type LookCheck } from '../../../shared/look-gate'
import { ConfirmAct } from '../components/ConfirmAct'
import { errText } from '../ide/types'
import { LookEditor } from './LookEditor'
import { LookPreview } from './LookPreview'
import { LookVerdict } from './LookVerdict'
import { showLook } from './look-state'
import { useDarkScheme } from './use-dark'

// Settings → Look (SIGNOFF-61): the looks on this computer as small drawings, and how to share them.
// - Use switches at once. The main process checks the look first and hands back the values to show.
// - Import…, Paste a look and Duplicate & edit all end in the same place: the look is checked, shown with any
//   reason it is refused, and saved only when it passes and you press Add (or Save).
// - Export… and Copy as text give the same JSON, written by the app.
// - Looks are data, so all of this works with developer tools off. Nothing here uses the network.
type Data = { list: LookList & CurrentLook; house: House }
type Panel = null | { kind: 'paste' } | { kind: 'incoming'; from: string; text: string; check: LookCheck } | { kind: 'edit'; from: Look }

export function LookSettings(): React.JSX.Element {
  const dark = useDarkScheme()
  const theme = dark ? 'dark' : 'light'
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>(null)
  const [pasted, setPasted] = useState('')
  const fail = (e: unknown): void => setErr(errText(e))
  const load = useCallback((): Promise<void> => Promise.all([window.api.looks.list(), window.api.looks.house()]).then(([list, house]) => setData({ list, house }), (e: unknown) => setErr(errText(e))), [])
  useEffect(() => { void load() }, [load])
  const start = (): void => { setErr(null); setNote(null) }

  const use = (id: string): void => {
    start()
    window.api.looks.use(id).then((r) => {
      if (!r.ok) return setErr(r.problems.join(' · '))
      showLook(r.id, r.applied)
      return load()
    }, fail)
  }
  const copy = (e: LookEntry): void => {
    start()
    window.api.looks.text(e.id).then((t) => navigator.clipboard.writeText(t)).then(() => setNote(`Copied “${e.name}” as text. Paste it into a chat or a message to share it.`), fail)
  }
  const exportFile = (e: LookEntry): void => {
    start()
    window.api.looks.exportFile(e.id).then((path) => { if (path) setNote(`Saved “${e.name}” to ${path}`) }, fail)
  }
  const importFile = (): void => {
    start()
    window.api.looks.importFile().then((r) => { if (r) setPanel({ kind: 'incoming', from: r.file, text: r.text, check: r.check }) }, fail)
  }
  const checkPasted = (): void => {
    start()
    window.api.looks.check(pasted).then((check) => setPanel({ kind: 'incoming', from: 'the text you pasted', text: pasted, check }), fail)
  }
  const add = (text: string): Promise<void> => {
    start()
    return window.api.looks.add(text).then((r) => {
      if (!r.ok) return setPanel({ kind: 'incoming', from: 'that look', text, check: r.check })
      setPanel(null)
      setPasted('')
      setNote(`Added “${r.entry.name}”. Press Use on it to switch.`)
      return load()
    }, fail)
  }
  const remove = (e: LookEntry): Promise<void> => {
    start()
    return window.api.looks.remove(e.id).then((c) => { showLook(c.id, c.applied); return load() })
  }

  if (!data) return <div className="meta">{err ?? 'Loading…'}</div>
  const { list, house } = data
  if (panel?.kind === 'edit') {
    return (
      <>
        <div className="look-top"><button className="link" onClick={() => setPanel(null)}>‹ All looks</button><span className="meta">Editing a copy of “{panel.from.name}”. The app does not change until you save it and press Use.</span></div>
        <LookEditor from={panel.from} house={house} dark={dark} close={() => setPanel(null)}
          save={(text) => window.api.looks.add(text).then((r) => { if (r.ok) { setPanel(null); setNote(`Saved “${r.entry.name}”. Press Use on it to switch.`); void load() } return r })} />
      </>
    )
  }
  return (
    <>
      <div className="meta">A look changes colours, fonts, corners and spacing. It is a small data file with no code in it, so a look from someone else is safe to try. Cards that ask for your approval keep their contrast in every look: one that would blur them is refused, with the reason.</div>
      <div className="look-top">
        <button className="sm" onClick={importFile}>Import…</button>
        <button className="sm" onClick={() => { start(); setPanel(panel?.kind === 'paste' ? null : { kind: 'paste' }) }}>Paste a look</button>
        {list.id !== DEFAULT_LOOK_ID && <button className="sm" onClick={() => use(DEFAULT_LOOK_ID)}>Back to Sign Here</button>}
      </div>
      {list.problem && <div className="err" role="alert">{list.problem}</div>}
      {err && <div className="err" role="alert">{err}</div>}
      {note && <div className="look-note" role="status">✓ {note}</div>}

      {panel?.kind === 'paste' && (
        <div className="look-panel">
          <h4>Paste a look</h4>
          <textarea value={pasted} spellCheck={false} placeholder={'{ "look": 1, "name": "…", "base": "both", … }'} aria-label="The look, as text" onChange={(e) => setPasted(e.target.value)} />
          <div className="bar"><button className="sm primary" disabled={!pasted.trim()} onClick={checkPasted}>Check it</button><button className="sm" onClick={() => setPanel(null)}>Cancel</button><span className="meta">Nothing is added until it passes the check and you press Add.</span></div>
        </div>
      )}
      {panel?.kind === 'incoming' && (
        <div className="look-panel">
          <h4>{panel.check.look ? `“${panel.check.look.name}”` : 'This look'} from {panel.from}</h4>
          <div className="look-incoming">
            {panel.check.applied ? <LookPreview tokens={effectiveTokens(house, panel.check.applied, theme)} applied={panel.check.applied} /> : <div className="look-broken">Cannot be drawn</div>}
            <div>
              {panel.check.look && <div className="meta">{[panel.check.look.author && `By ${panel.check.look.author}`, panel.check.look.description].filter(Boolean).join(' · ')}</div>}
              <LookVerdict check={panel.check} refused="Refused. It cannot be added:" />
              <div className="bar"><button className="sm primary" disabled={!panel.check.ok} onClick={() => void add(panel.text)}>Add</button><button className="sm" onClick={() => setPanel(null)}>{panel.check.ok ? 'Cancel' : 'Close'}</button></div>
            </div>
          </div>
        </div>
      )}

      <div className="look-grid">
        {list.looks.map((e) => {
          const inUse = e.id === list.id
          return (
            <div key={e.id} className={'look-card' + (inUse ? ' on' : '')} role="group" aria-label={`Look: ${e.name}`} data-look={e.id}>
              {e.applied ? <LookPreview tokens={effectiveTokens(house, e.applied, theme)} applied={e.applied} /> : <div className="look-broken">Cannot be drawn</div>}
              <div className="look-name"><b title={e.name}>{e.name}</b>{inUse && <span className="look-inuse">✓ In use</span>}{e.look && e.look.base !== 'both' && <span className="meta">{e.look.base} only</span>}</div>
              <div className="meta look-desc">{[e.look?.description, e.look?.author && !e.builtin ? `By ${e.look.author}` : ''].filter(Boolean).join(' · ') || (e.builtin ? '' : 'Your look')}</div>
              {!e.ok && <ul className="err look-problems">{e.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
              <div className="look-acts">
                <button className={inUse ? 'sm' : 'sm primary'} disabled={inUse || !e.ok} onClick={() => use(e.id)}>{inUse ? 'In use' : 'Use'}</button>
                <button className="sm" disabled={!e.look} onClick={() => { start(); setPanel({ kind: 'edit', from: e.look! }) }}>Duplicate &amp; edit</button>
              </div>
              <div className="look-more">
                <button className="link" disabled={!e.look} onClick={() => exportFile(e)}>Export…</button>
                <button className="link" disabled={!e.look} onClick={() => copy(e)}>Copy as text</button>
                {!e.builtin && <ConfirmAct label="Remove" ask="Remove this look?" yes="Remove" no="Keep" className="link" title="Delete this look's file from this computer" run={() => remove(e)} />}
              </div>
            </div>
          )
        })}
      </div>
      {list.ignored.length > 0 && (
        <details className="meta"><summary>{list.ignored.length} file{list.ignored.length === 1 ? '' : 's'} in the looks folder not shown</summary><ul>{list.ignored.map((x) => <li key={x}>{x}</li>)}</ul></details>
      )}
    </>
  )
}
