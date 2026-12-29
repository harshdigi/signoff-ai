// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useRef, useState } from 'react'
import { PLAIN } from '../../../shared/plain-words'
import { errText } from '../ide/types'
import { Chev, Icon } from '../ide/icons'
import { Menu } from '../ide/Menu'
import { CustomizeAsks } from './AutonomyEditor'
import { alwaysAsks, ASK_CHOICES, ASK_DETAIL, askLabel, AUTO_QUESTION, autoModeState, chipLabel, NOT_IN_EFFECT, TALKING, type AskChoice, type AutoModeState } from './claude-asks'
import type { Autonomy, Catalog, Choice } from './autonomy-choice'
import { MODES, MODE_SAYS } from './modes'

// Claude asks (SIGNOFF-60): the chip in the session header, and its menu. It replaces the ⋯ Advanced popover.
// - Three choices, saved and told to the session at once; Customize… opens the per-item switches.
// - claudeMode: the chat's Claude Code permission mode, from the board. A choice that needs Auto mode asks once
//   whether to switch; after "Not now" the chip keeps saying the choice is not in effect.
// - Just talk on (the chat box's chip): this chip says so, and its menu can turn it off.
// - The permission mode is here too, so everything about being asked is in one place.
// - No session yet (a new chat): the chip shows the default from Settings and cannot be changed.
type Info = Catalog & { autonomy: Autonomy; discuss?: boolean } // discuss: a session's Just talk; a new chat has none

// Sessions where the user answered "Not now", for this run of the window.
const declinedAuto = new Set<string>()

// The three choices as radio cards. Also used by Settings for the default.
export function AskChoices({ name, mode, pick }: { name: string; mode: string; pick: (c: AskChoice) => void }): React.JSX.Element {
  return (
    <>
      {ASK_CHOICES.map((k) => (
        <label key={k} className={'choice' + (mode === k ? ' on' : '')}>
          <input type="radio" name={name} checked={mode === k} onChange={() => pick(k)} />
          <b>{PLAIN.asks[k]}</b><span>{ASK_DETAIL[k]}</span>
        </label>
      ))}
    </>
  )
}

// The one question (or, after Not now, the standing hint) about Auto mode.
export function AutoModeNote({ state, question, toAuto, notNow }: { state: AutoModeState; question: string; toAuto: () => void; notNow: () => void }): React.JSX.Element | null {
  if (state === 'in-effect') return null
  if (state === 'ask') return (
    <div className="asks-auto" role="alert">
      <span>{question}</span>
      <span className="asks-auto-btns"><button className="sm primary" onClick={toAuto}>Switch</button><button className="sm" onClick={notNow}>Not now</button></span>
      <span className="meta">In Auto mode Claude Code stops asking permission for each step. Until then Claude asks you everything.</span>
    </div>
  )
  return <div className="asks-auto"><span>Not in effect: without Auto mode Claude asks you everything.</span><button className="link" onClick={toAuto}>Switch to Auto mode</button></div>
}

export default function ClaudeAsks({ session, claudeMode }: { session: string | null; claudeMode: string | null }): React.JSX.Element | null {
  const [info, setInfo] = useState<Info | null>(null)
  const [customizing, setCustomizing] = useState(false)
  const [, redraw] = useState(0) // after Not now: declinedAuto is not React state
  const [err, setErr] = useState<string | null>(null)
  // Only the latest read counts: an answer for the session shown before must not replace this one's.
  const latest = useRef(0)
  const load = useCallback(() => {
    const mine = ++latest.current
    const read: Promise<Info> = session
      ? window.api.autonomy.get(session)
      : Promise.all([window.api.autonomy.catalog(), window.api.settings.get()]).then(([c, s]: [Catalog, { autonomy: Autonomy }]) => ({ ...c, autonomy: s.autonomy }))
    read.then((i) => { if (mine === latest.current) { setInfo(i); setErr(null) } }, (e: unknown) => { if (mine === latest.current) setErr(errText(e)) })
  }, [session])
  useEffect(() => {
    load()
    window.addEventListener('autonomy-changed', load)
    window.addEventListener('settings-saved', load)
    return () => { window.removeEventListener('autonomy-changed', load); window.removeEventListener('settings-saved', load) }
  }, [load])
  if (!info) return err ? <span className="err" title={err}>{PLAIN.asks.chip}: could not be read</span> : null
  const a = info.autonomy
  const changed = (): void => { load(); window.dispatchEvent(new Event('autonomy-changed')) }
  const change = (choice: Choice): void => {
    if (!session) return
    setErr(null)
    // A new choice puts the question again.
    declinedAuto.delete(session)
    window.api.autonomy.set(session, choice).then(changed, (e: unknown) => setErr(errText(e)))
  }
  const setMode = (mode: string): void => {
    if (session) window.api.chat.setMode(session, mode).then(changed, (e: unknown) => setErr(errText(e)))
  }
  const toAuto = (): void => setMode('auto')
  const letItWork = (): void => {
    if (session) window.api.autonomy.discuss(session, false).then(changed, (e: unknown) => setErr(errText(e)))
  }
  const notNow = (): void => {
    if (!session) return
    declinedAuto.add(session)
    redraw((n) => n + 1)
  }
  // A new chat has no permission mode yet, so nothing to warn about.
  const auto = session ? autoModeState(a, claudeMode, declinedAuto.has(session)) : 'in-effect'
  const talking = info.discuss === true
  const off = !talking && auto !== 'in-effect'
  const title = !session ? 'How much Claude asks you. Change it once the chat has started; the default is in Settings.'
    : talking ? `${TALKING.note} Click to let it work.`
    : off ? `${chipLabel(a.mode)}. Not in effect: this chat is not in Auto mode, so Claude asks you everything.`
    : `${chipLabel(a.mode)}. Click to change how much Claude asks you in this session.`
  return (
    <>
      <Menu className="asks" align="right" panelClass="asks-menu" closeOnPick={false} trigger={({ toggle, open }) => (
        <button className={'asks-chip' + (off ? ' off' : '')} disabled={!session} title={title} aria-haspopup="true" aria-expanded={open} onClick={toggle}>
          <span className="asks-chip-text">{talking ? <b>{TALKING.chip}</b> : <>{PLAIN.asks.chip}: <b>{askLabel(a.mode)}</b></>}</span>
          {off && <span className="asks-off">{NOT_IN_EFFECT}</span>}
          <Chev open />
        </button>
      )}>
        <div className="asks-body">
          {talking && <div className="asks-auto"><span>{TALKING.note}</span><button className="sm primary" onClick={letItWork}>{TALKING.off}</button><span className="meta">Your choice below applies once it works.</span></div>}
          <div className="asks-title">How much should Claude ask you?</div>
          <AskChoices name="claude-asks" mode={a.mode} pick={(k) => change({ mode: k })} />
          {a.mode === 'custom' && (
            <label className="choice on">
              <input type="radio" checked readOnly />
              <b>{PLAIN.asks.custom}</b><span>Your own mix from Customize: Claude decides {a.items.length} kinds of thing on its own{a.plan ? ', after you approve the plan' : ''}.</span>
            </label>
          )}
          {!talking && <AutoModeNote state={auto} question={AUTO_QUESTION.chat} toAuto={toAuto} notNow={notNow} />}
          <label className="asks-mode"><span>Permission for each step</span>
            <select value={claudeMode ?? 'default'} title="Claude Code permission mode (⇧Tab in the chat cycles it)" onChange={(e) => setMode(e.target.value)}>
              {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <span className="meta">{MODE_SAYS[claudeMode ?? 'default']}</span>
          </label>
          <p className="meta asks-always"><Icon name="lock" />{alwaysAsks(info.locked)}.</p>
          {err && <div className="err">{err}</div>}
          <div className="asks-foot"><button className="link" onClick={() => setCustomizing(true)}>Customize…</button><span className="meta">For this session. The default is in Settings.</span></div>
        </div>
      </Menu>
      {customizing && <CustomizeAsks catalog={info} value={a} change={change} scope="this session" close={() => setCustomizing(false)} err={err} />}
    </>
  )
}
