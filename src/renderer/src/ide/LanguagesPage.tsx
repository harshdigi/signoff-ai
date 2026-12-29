// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useState } from 'react'
import { fileTypeProblem, type FileTypes } from '../../../shared/file-types'
import { knownLanguage, programLineOf, STATUS_WORDS, type LanguageHelp } from '../../../shared/language-servers'
import { useEditorServices } from './editor-services'
import { readLanguageHelp, useLanguageHelp } from './language-help'
import { languageChoices } from './languages'
import { errText } from './types'

// Settings → General → Languages (SIGNOFF-63), for everyone:
// - Smarter help: one row per language the app knows a language server for. The app installs nothing; the languages
//   with no server installed sit together under one fold, each with the commands to copy. The switch turns a language on (a macOS dialog allows the program)
//   or off ("never"); nothing in this page can allow a program.
// - File types: which language a file ending or name opens as (the fileTypes setting).
const ORDER: Record<LanguageHelp['status'], number> = { changed: 0, available: 1, on: 2, never: 3, missing: 4 }
// The state's pill, in the app's existing pill colours (main.css).
const PILL: Record<LanguageHelp['status'], string> = { on: 'pill done', available: 'pill open', changed: 'pill open', never: 'pill', missing: 'pill' }

export default function LanguagesPage({ back, fileTypes, saveFileTypes, saveError }: { back: () => void; fileTypes: FileTypes; saveFileTypes: (next: FileTypes) => void; saveError: string | null }): React.JSX.Element {
  const { state, error, reading } = useLanguageHelp()
  const [err, setErr] = useState<string | null>(null)
  const fail = (e: unknown): void => setErr(errText(e))
  const rows = [...(state?.languages ?? [])].sort((a, b) => ORDER[a.status] - ORDER[b.status])
  const installed = rows.filter((l) => l.status !== 'missing')
  const missing = rows.filter((l) => l.status === 'missing')
  const row = (l: LanguageHelp): React.JSX.Element => <LanguageRow key={l.id} l={l} flip={flip} pick={(server) => window.api.languages.pick(l.id, server).catch(fail)} />
  const flip = (l: LanguageHelp, on: boolean): void => {
    setErr(null)
    if (on) window.api.languages.turnOn(l.id).catch(fail)
    else window.api.languages.setNever(l.id, true).catch(fail)
  }
  return (
    <div className="lang-page">
      <button className="link" onClick={back}>← General</button>
      <h4>Smarter help</h4>
      <div className="meta">Go to definition, hover and error marks come from a language server: a program for one language, already installed on this computer. Signoff AI installs nothing, and runs one only after you allow it. Without one, go to definition still works by searching the code.</div>
      <div className="bar">
        <button className="sm" disabled={reading} onClick={() => { setErr(null); void readLanguageHelp(true) }}>Check again</button>
        <span className="meta">{reading ? 'Looking for installed language servers…' : state ? `Checked at ${new Date(state.checkedAt).toLocaleTimeString()}. Nothing is run to check.` : ''}</span>
      </div>
      {(err ?? error) && <div className="err" role="alert">{err ?? error}</div>}
      {state && !installed.length && <div className="meta">No language server the app knows is installed on this computer yet.</div>}
      {installed.length > 0 && <div className="lang-list">{installed.map(row)}</div>}
      {missing.length > 0 && (
        <details className="lang-missing">
          <summary>Not installed: {missing.length} more {missing.length === 1 ? 'language' : 'languages'}, with the commands to install each</summary>
          <div className="lang-list">{missing.map(row)}</div>
        </details>
      )}
      <h4>File types</h4>
      <FileTypeRows types={fileTypes} save={saveFileTypes} />
      {saveError && <div className="err" role="alert">Not saved: {saveError}</div>}
    </div>
  )
}

function LanguageRow({ l, flip, pick }: { l: LanguageHelp; flip: (l: LanguageHelp, on: boolean) => void; pick: (server: string) => void }): React.JSX.Element {
  const known = knownLanguage(l.id)
  return (
    <div className={'lang-row ' + l.status} data-language={l.id}>
      <div className="lang-main">
        <b className="lang-name">{l.name}</b>
        <span className={PILL[l.status]}>{STATUS_WORDS[l.status]}</span>
        {l.server && l.installed.length < 2 && <span className="meta lang-server" title={l.server.path}>{l.server.name}{l.server.unverified ? ' · may need adjusting' : ''}</span>}
        {l.installed.length > 1 && (
          <label className="inline lang-server">Use{' '}
            <select value={l.server?.id} onChange={(e) => pick(e.target.value)} aria-label={`Language server for ${l.name}`}>
              {l.installed.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
        <span className="grow" />
        {l.status !== 'missing' && (
          <label className="inline lang-switch" title={l.status === 'on' ? 'Switch off' : 'Switch on: a system dialog asks you to allow the program'}>
            <input type="checkbox" role="switch" checked={l.status === 'on'} onChange={(e) => flip(l, e.target.checked)} aria-label={`Smarter help for ${l.name}`} />
          </label>
        )}
      </div>
      {l.status === 'changed' && l.server && <div className="meta">{l.server.name} is not the program you allowed any more (it was updated or moved). Switch it on to allow it again.</div>}
      {l.status === 'missing' && known && (
        <details className="lang-install">
          <summary>How to install</summary>
          {known.servers.map((s) => (
            <div key={s.id} className="lang-install-server">
              <span className="meta">{s.name}{s.unverified ? ' · may need adjusting' : ''} (runs as <code>{programLineOf(s)}</code>)</span>
              {s.install.map((h) => <InstallLine key={h.with} with={h.with} command={h.command} />)}
            </div>
          ))}
          <div className="meta">Run one in your own terminal, then press Check again.</div>
        </details>
      )}
    </div>
  )
}

function InstallLine({ with: tool, command }: { with: string; command: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <div className="lang-install-line">
      <span className="meta">{tool}</span>
      <code>{command}</code>
      <button className="sm" onClick={() => void navigator.clipboard.writeText(command).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) })}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  )
}

// File endings or names, each with the language it opens as. A change is saved at once.
function FileTypeRows({ types, save }: { types: FileTypes; save: (next: FileTypes) => void }): React.JSX.Element {
  useEditorServices() // the full language list is the editor's; it starts here when no file was opened yet
  const [key, setKey] = useState('')
  const [language, setLanguage] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const choices = languageChoices()
  const add = (): void => {
    const k = key.trim()
    const bad = fileTypeProblem(k, language) ?? (k in types ? `${k} is already in the list` : null)
    if (bad) return setProblem(bad)
    save({ ...types, [k]: language })
    setKey('')
    setProblem(null)
  }
  const names = new Map(choices.map((c) => [c.id, c.name]))
  const options = (current: string): React.JSX.Element[] => [
    ...(current && !names.has(current) ? [<option key={current} value={current}>{current}</option>] : []),
    ...choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)
  ]
  return (
    <>
      <div className="meta">Open files with this ending, or this exact name, as the language you pick. Applies to files you open from now on.</div>
      {Object.entries(types).map(([k, id]) => (
        <div key={k} className="inline file-type-row">
          <code className="file-type-key">{k}</code>
          <span className="meta">opens as</span>
          <select value={id} onChange={(e) => save({ ...types, [k]: e.target.value })} aria-label={`Language for ${k}`}>{options(id)}</select>
          <button className="sm" onClick={() => save(Object.fromEntries(Object.entries(types).filter(([x]) => x !== k)))}>Remove</button>
        </div>
      ))}
      {!Object.keys(types).length && <div className="meta">No file types of your own yet.</div>}
      <div className="inline file-type-row">
        <input value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} placeholder=".jbuilder or Brewfile" aria-label="File ending or name" />
        <span className="meta">opens as</span>
        <select value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Language">
          <option value="">Pick a language</option>
          {options('')}
        </select>
        <button className="sm" disabled={!key.trim() || !language} onClick={add}>Add</button>
      </div>
      {problem && <div className="err" role="alert">{problem}</div>}
    </>
  )
}
