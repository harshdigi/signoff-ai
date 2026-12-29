// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { keys } from './platform'
import * as monaco from 'monaco-editor'
import { useEffect, useRef, useState } from 'react'
import { useGoTo } from './use-go-to'
import { base, errText } from './types'
import { useEditorTheme } from '../addons/use-addons'
import { EDITOR_OPTIONS, setEditorTheme, useEditorServices } from './editor-services'
import { checkDisk, keepMine, openBuffer, reloadFromDisk, saveBuffer, useBufferState, type FileBuffer } from './file-buffers'
import { serverSymbols, type ServerSymbol } from './lsp-monaco'
import { symbolTrail } from './breadcrumbs'
import { languageOf } from './languages'
import { hideHelpBarForNow, useHelpBar } from './language-help'

// A file opened from Search, the Files view or a code link, as an editor (SIGNOFF-59 step 4): scrolled to the line,
// with that line marked. ⌘S saves it into the repo, and the edit shows in Changes like any other.
// - Edits stay while the tab is open (file-buffers.ts); closing a tab with unsaved changes asks first (Editor.tsx).
// - A change on disk reloads a clean file; with unsaved edits a bar asks: Reload / Keep mine.
// - ⌘-click or F12 goes to a definition, ⇧F12 lists references (go-to.ts): from a language server when one runs.
// - Breadcrumbs: the path, and the symbol at the cursor when a language server gives symbols.
// - A language server that is installed but not turned on yet is offered in one small bar (SIGNOFF-63): never a
//   dialog by itself. Turn on opens the macOS dialog that allows the program; nothing in this page can allow it.
const warnDisk = (e: unknown): void => console.warn('file view: could not check the file on disk', e)

export default function FileView({ root, path, line, at, dark }: { root: string; path: string; line?: number; at?: number; dark: boolean }): React.JSX.Element {
  const services = useEditorServices()
  const [buf, setBuf] = useState<FileBuffer | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [trail, setTrail] = useState<string[]>([])
  const host = useRef<HTMLDivElement>(null)
  const ed = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const marks = useRef<monaco.editor.IEditorDecorationsCollection | null>(null)
  const nav = useGoTo()
  const theme = useEditorTheme(dark)
  const { dirty, conflict } = useBufferState(buf)
  const help = useHelpBar(buf ? languageOf(path) : null)
  const turnOnHelp = (language: string): void => {
    window.api.languages.turnOn(language).then((r) => { if (r.asked && !r.allowed) hideHelpBarForNow(language) }, (e: unknown) => setErr(errText(e)))
  }
  useEffect(() => {
    if (services !== 'ready') return
    let live = true
    window.api.code.read(root, path).then((text) => {
      if (!live) return
      const b = openBuffer(root, path, text) // a tab shown again keeps its edits
      setBuf(b)
      void checkDisk(b).catch(warnDisk)
    }, (e: unknown) => { if (live) setErr(errText(e)) })
    return () => { live = false }
  }, [services, root, path])
  useEffect(() => void setEditorTheme(theme), [theme])
  // The repos changed: maybe this file.
  useEffect(() => {
    if (!buf) return
    return window.api.workspace.onChanged(() => void checkDisk(buf).catch(warnDisk))
  }, [buf])
  const save = async (b: FileBuffer): Promise<void> => {
    try {
      await saveBuffer(b)
      setErr(null)
    } catch (e) {
      setErr(`Not saved: ${errText(e)}`)
    }
  }
  const saveRef = useRef(save)
  useEffect(() => { saveRef.current = save })
  // The editor, on this view's element, showing the buffer's model.
  useEffect(() => {
    if (!buf || !host.current) return
    const e = monaco.editor.create(host.current, { ...EDITOR_OPTIONS, model: buf.model })
    ed.current = e
    marks.current = e.createDecorationsCollection()
    nav.attach(e, root, path, true)
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void saveRef.current(buf))
    let symbols: ServerSymbol[] = []
    let stale = true // symbols are asked again after an edit, on the next cursor move
    const showTrail = (): void => {
      const line0 = (e.getPosition()?.lineNumber ?? 1) - 1
      if (!stale) return setTrail(symbolTrail(symbols, line0))
      stale = false
      void serverSymbols(buf.model).then((s) => { symbols = s ?? []; setTrail(symbolTrail(symbols, line0)) }, (er: unknown) => console.warn('breadcrumbs:', er))
    }
    const subs = [e.onDidChangeCursorPosition(showTrail), buf.model.onDidChangeContent(() => { stale = true })]
    return () => {
      for (const s of subs) s.dispose()
      e.dispose()
      ed.current = null
    }
  }, [buf]) // eslint-disable-line react-hooks/exhaustive-deps -- nav, root and path are fixed for this buffer
  const reveal = (): void => {
    if (!ed.current || !line) return
    ed.current.revealLineInCenter(line)
    ed.current.setPosition({ lineNumber: line, column: 1 })
    marks.current?.set([{ range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 }, options: { isWholeLine: true, className: 'fv-line' } }])
  }
  useEffect(reveal, [line, at, buf])
  const parts = path.split('/')
  return (
    <div className="file-view">
      <div className="fv-head">
        <span className="fv-crumbs" title={`${root}/${path}`}>
          {[base(root), ...parts].map((p, i) => <span key={i} className={'fv-crumb' + (i === parts.length ? ' file' : '')}>{p}</span>)}
          {trail.map((s, i) => <span key={`s${i}`} className="fv-crumb sym">{s}</span>)}
        </span>
        {line ? <span className="meta">line {line}</span> : null}
        {dirty && <span className="meta fv-dirty">Unsaved</span>}
        {buf && <button className="fv-save" disabled={!dirty} onClick={() => void save(buf)} title={keys('Save (⌘S)')}>Save</button>}
      </div>
      {conflict && buf && (
        <div className="fv-conflict">
          <span>Changed on disk.</span>
          <button onClick={() => reloadFromDisk(buf)}>Reload</button>
          <button onClick={() => keepMine(buf)} title="Keep your edits; Save then writes over the file">Keep mine</button>
        </div>
      )}
      {help && (
        <div className="fv-help" role="status">
          <span className="fv-help-text">{help.text}</span>
          <button className="sm primary" onClick={() => turnOnHelp(help.language)}>Turn on</button>
          <button className="sm" title="Hide this until the app is opened again" onClick={() => hideHelpBarForNow(help.language)}>Not now</button>
          <button className="sm" title="Undo in Settings → General → Languages" onClick={() => void window.api.languages.setNever(help.language, true).catch((e: unknown) => setErr(errText(e)))}>{help.never}</button>
        </div>
      )}
      {err && <p className="err pad">{err}</p>}
      {typeof services === 'object' && <p className="err pad">{services.error}</p>}
      {!buf && !err && typeof services !== 'object' && <p className="empty pad">Loading…</p>}
      <div className="fv-body" ref={host} hidden={!buf} />
      {nav.peek}
    </div>
  )
}
