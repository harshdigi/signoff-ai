// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useMemo, useState } from 'react'
import { hex6, parseColour, toHex } from '../../../shared/colour'
import { resolveValue, type Theme } from '../../../shared/css-tokens'
import { ACCENT_STYLES, BASES, COLOUR_GROUPS, CORNERS, DENSITIES, DOCK_PLACES, EDITOR_THEMES, lookText, MAIN_TOKENS, MONO_FONTS, UI_FONTS, type AppliedLook, type ColourToken, type Look } from '../../../shared/look'
import type { AddedLook } from '../../../shared/look-api'
import { checkLook, effectiveTokens, type House } from '../../../shared/look-gate'
import { errText } from '../ide/types'
import { LookPreview } from './LookPreview'
import { LookVerdict } from './LookVerdict'

// Duplicate & edit: a copy of a look with its main colours and choices to change.
// - Every change is checked at once with the same function the main process uses (checkLook), so the drawing and
//   the contrast list follow as you type. Saving asks the main process, which checks again.
// - Dark and Light are edited one at a time; a colour left alone stays the house's.
// - Nothing changes in the app until the saved look is used.
const WORDS: Partial<Record<ColourToken, string>> = {
  page: 'Page', desk: 'Sidebar and bars', sheet: 'Cards', ink: 'Text', quiet: 'Quiet text', line: 'Lines', brand: 'Flags and Approve', 'on-brand': 'Text on Approve',
  'brand-ink': 'Flag colour as text', 'brand-tint': 'Waiting background', accent: 'Links, Claude at work', ok: 'Done', bad: 'Decline and errors'
}
const BASE_WORDS: Record<Look['base'], string> = { both: 'Dark and light', dark: 'Dark only', light: 'Light only' }
const title = (s: string): string => s[0].toUpperCase() + s.slice(1)
const colours = (base: Look['base'], t: Theme): boolean => base === 'both' || base === t

type Props = { from: Look; house: House; dark: boolean; save: (text: string) => Promise<AddedLook>; close: () => void }

export function LookEditor({ from, house, dark, save, close }: Props): React.JSX.Element {
  const [draft, setDraft] = useState<Look>(() => ({ ...structuredClone(from), name: `${from.name} copy`.slice(0, 60), author: '' }))
  const [theme, setTheme] = useState<Theme>(from.base === 'both' ? (dark ? 'dark' : 'light') : from.base)
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const covers = (t: Theme): boolean => colours(draft.base, t)
  // The file this draft would be. A theme the look does not colour keeps its values here, out of the file.
  const text = useMemo(() => lookText({ ...draft, tokens: { dark: colours(draft.base, 'dark') ? draft.tokens.dark : {}, light: colours(draft.base, 'light') ? draft.tokens.light : {} } }), [draft])
  const check = useMemo(() => checkLook(house, text), [house, text])
  // While a value is half typed the format is wrong and there is nothing to draw: the last good drawing stays.
  const [lastGood, setLastGood] = useState<AppliedLook | null>(null)
  if (check.applied && check.applied !== lastGood) setLastGood(check.applied)
  const applied = check.applied ?? lastGood

  const set = (patch: Partial<Look>): void => setDraft((d) => ({ ...d, ...patch }))
  const setToken = (token: string, value: string | null): void => setDraft((d) => {
    const mine = { ...d.tokens[theme] }
    if (value === null) delete mine[token]
    else mine[token] = value
    return { ...d, tokens: { ...d.tokens, [theme]: mine } }
  })
  const submit = (): void => {
    setSaving(true)
    setErr(null)
    save(text).then((r) => { if (!r.ok) setErr(r.check.problems.join(' · ')) }, (e: unknown) => setErr(errText(e))).finally(() => setSaving(false))
  }

  const tokenRow = (token: ColourToken): React.JSX.Element => {
    const own = draft.tokens[theme][token] as string | undefined
    const houseValue = resolveValue(house.tokens[theme], `var(--${token})`) ?? ''
    const value = own ?? houseValue
    const parsed = parseColour(value)
    const swatch = (hex6(parsed ? toHex({ ...parsed, a: 1 }) : houseValue) ?? '#000000').toLowerCase()
    return (
      <label key={token} className="look-token">
        <span title={`--${token}`}>{WORDS[token] ?? token}</span>
        {token !== 'mark' && <input type="color" value={swatch} disabled={!covers(theme)} onChange={(e) => setToken(token, e.target.value.toUpperCase())} aria-label={`${WORDS[token] ?? token}: pick a colour`} />}
        <input type="text" className="look-hex" value={value} disabled={!covers(theme)} spellCheck={false} onChange={(e) => setToken(token, e.target.value)} aria-label={`${WORDS[token] ?? token}: colour value`} />
        {own !== undefined && <button className="link" onClick={(e) => { e.preventDefault(); setToken(token, null) }} title="Back to the house colour">Reset</button>}
      </label>
    )
  }
  const select = <T extends string>(label: string, value: T, options: readonly T[], words: (v: T) => string, change: (v: T) => void): React.JSX.Element => (
    <label><span>{label}</span><select value={value} onChange={(e) => change(e.target.value as T)}>{options.map((o) => <option key={o} value={o}>{words(o)}</option>)}</select></label>
  )
  const rest = COLOUR_GROUPS.map((g) => ({ title: g.title, tokens: g.tokens.filter((t) => !MAIN_TOKENS.includes(t)) })).filter((g) => g.tokens.length)

  return (
    <div className="look-editor">
      <div className="look-form">
        <h4>About</h4>
        <label><span>Name</span><input type="text" value={draft.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} /></label>
        <label><span>Made by</span><input type="text" value={draft.author} maxLength={80} placeholder="Your name, if you share it" onChange={(e) => set({ author: e.target.value })} /></label>
        <label><span>Description</span><input type="text" value={draft.description} maxLength={280} onChange={(e) => set({ description: e.target.value })} /></label>

        <h4>Colours</h4>
        {select('This look colours', draft.base, BASES, (b) => BASE_WORDS[b], (base) => { set({ base }); if (base !== 'both') setTheme(base) })}
        <div className="look-tabs" role="tablist" aria-label="Theme to edit">
          {(['dark', 'light'] as const).map((t) => <button key={t} role="tab" aria-selected={theme === t} className={theme === t ? 'on' : ''} disabled={!covers(t)} onClick={() => setTheme(t)}>{title(t)}</button>)}
        </div>
        {MAIN_TOKENS.map(tokenRow)}
        <details>
          <summary>More colours</summary>
          {rest.map((g) => <div key={g.title}><h4>{g.title}</h4>{g.tokens.map(tokenRow)}</div>)}
        </details>

        <h4>Shape and layout</h4>
        {select('Density', draft.density, DENSITIES, title, (density) => set({ density }))}
        {select('Corners', draft.corners, CORNERS, title, (corners) => set({ corners }))}
        {select('“Needs you” drawn as', draft.accentStyle, ACCENT_STYLES, title, (accentStyle) => set({ accentStyle }))}
        {select('“Waiting on you” sits', draft.panels.waitingDock, DOCK_PLACES, (p) => (p === 'top' ? 'Above the chat' : 'Below the chat'), (waitingDock) => set({ panels: { waitingDock } }))}
        <label><span>Left rail</span><input type="checkbox" checked={draft.rail.labels} onChange={(e) => set({ rail: { labels: e.target.checked } })} /> Show a word under each icon</label>

        <h4>Fonts and code</h4>
        {select('App font', draft.fonts.ui, Object.keys(UI_FONTS) as (keyof typeof UI_FONTS)[], title, (ui) => set({ fonts: { ...draft.fonts, ui } }))}
        {select('Code font', draft.fonts.mono, Object.keys(MONO_FONTS) as (keyof typeof MONO_FONTS)[], title, (mono) => set({ fonts: { ...draft.fonts, mono } }))}
        {select(`Editor theme (${theme})`, draft.editorTheme[theme] ?? '', ['', ...EDITOR_THEMES[theme]], (v) => v || 'The app’s own', (v) => set({ editorTheme: { ...draft.editorTheme, [theme]: v || null } }))}
      </div>

      <div className="look-side">
        {applied ? <LookPreview big tokens={effectiveTokens(house, applied, theme)} applied={applied} /> : <div className="look-broken">Nothing to draw yet</div>}
        <div className="meta">The {theme} theme{covers(theme) ? '' : ': not coloured by this look, so it stays the house’s'}.</div>
        <LookVerdict check={check} refused="Cannot be saved yet" />
        {err && <div className="err" role="alert">{err}</div>}
        <div className="bar"><button className="primary" disabled={!check.ok || saving} onClick={submit}>Save as a new look</button><button onClick={close}>Cancel</button></div>
      </div>
    </div>
  )
}
