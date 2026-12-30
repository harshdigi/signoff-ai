// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useState } from 'react'
import { settingUpText, type ShellPathState } from '../../../shared/setting-up'
import { errText } from './types'
import { PermissionList } from './Permissions'
import { SettingUp } from './SettingUp'
import { TOUR_STEPS } from './tour-flow'
import { FIRST_QUESTIONS_NOTE, setupDone, tmuxNote, type SetupNote } from './setup-copy'

// First-run setup (IDE/D16 H): Claude Code, sign-in, its first questions, git, the session engine (tmux). Shown on start when something is
// missing, and from the palette. A step's note may be a reason plus numbered lines: what Install does, in order.
type Check = { ok: boolean; detail: string }
type State = { platform: string; claude: Check & { version: string | null }; auth: Check & { method: string | null; plan: string | null }; firstQuestions: Check; git: Check; tmux: Check & { brew: boolean } }

// - settingUp: what the first seconds are spent on, or null.
// - A login shell that answers late may be the one that knows where claude is: checked again then, without a click.
export function useSetup(): { state: State | null; recheck: () => void; settingUp: string | null } {
  const [state, setState] = useState<State | null>(null)
  const [checking, setChecking] = useState(true)
  const [shell, setShell] = useState<ShellPathState>('known')
  const recheck = useCallback(() => {
    void window.api.setup.check().then(setState).finally(() => setChecking(false))
  }, [])
  useEffect(recheck, [recheck])
  useEffect(() => {
    let last: ShellPathState | null = null
    const heard = (now: ShellPathState): void => {
      if (last === 'slow' && now === 'known') recheck()
      last = now
      setShell(now)
    }
    const stop = window.api.shellPath.onState(heard)
    void window.api.shellPath.state().then((now) => { if (last === null) heard(now) })
    return stop
  }, [recheck])
  return { state, recheck, settingUp: settingUpText(shell, checking) }
}

// tour: set while the first-run walkthrough shows Setup as its first step (ide/Tour.tsx).
export default function SetupScreen({ state, recheck, showTerminal, close, tour, settingUp }: { settingUp: string | null; state: State | null; recheck: () => void; showTerminal: (id: string, title: string) => void; close?: () => void; tour?: { skip: () => void } }): React.JSX.Element {
  const [err, setErr] = useState<string | null>(null)
  const [running, setRunning] = useState<{ id: string; title: string } | null>(null)
  // Re-check when the terminal running a setup step exits.
  useEffect(() => window.api.terminal.onExit((e) => {
    if (running && e.id === running.id) {
      if (e.exitCode !== 0) window.api.failures.setup(running.title, e.exitCode)
      setRunning(null)
      recheck()
    }
  }), [running, recheck])
  const act = (p: Promise<{ id: string; title: string } | null>): void => {
    setErr(null)
    p.then((t) => { if (t) { setRunning(t); showTerminal(t.id, t.title) } }, (e: unknown) => setErr(errText(e)))
  }
  const ready = !!state && setupDone(state)
  // Not found while the login shell is still starting is not "not installed": no Install button until it has answered.
  const found = (c: Check | undefined): Check | undefined => (settingUp && !c?.ok ? undefined : c)
  const step = (n: number, title: string, c: Check | undefined, action: React.ReactNode, note?: string | SetupNote): React.JSX.Element => (
    <div className={'setup-step' + (c?.ok ? ' ok' : '')}>
      <span className="setup-mark">{!c ? '…' : c.ok ? '✓' : n}</span>
      <div className="grow">
        <b>{title}</b>
        <div className="meta">{c?.detail ?? 'Checking…'}</div>
        {note && !c?.ok && (typeof note === 'string' ? <div className="meta">{note}</div> : <><div className="meta">{note.why}</div><ol className="meta setup-steps">{note.steps.map((l) => <li key={l}>{l}</li>)}</ol></>)}
      </div>
      {c && !c.ok && action}
    </div>
  )
  return (
    // While a step runs, the bottom of the window stays free for its terminal.
    <div className={'overlay' + (running ? ' above-panel' : '')}>
      <div className="dialog setup">
        {tour && <div className="tour-progress meta">Step 1 of {TOUR_STEPS.length} · Setup <button className="link" aria-label="Skip tour" onClick={tour.skip}>Skip tour</button></div>}
        <h3>Set up Signoff AI</h3>
        <p className="meta">The app works on top of your own Claude Code. It never bundles Claude Code and never sees your login.</p>
        <SettingUp text={settingUp} />
        {step(1, 'Claude Code', found(state?.claude),
          <button className="primary" disabled={!!running} onClick={() => act(window.api.setup.installClaude())}>Install</button>,
          `Runs Anthropic's official installer in a terminal below: ${state?.platform === 'win32' ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash'}`)}
        {step(2, 'Sign in to Claude', state?.claude.ok ? state.auth : undefined,
          <button className="primary" disabled={!!running || !state?.claude.ok} onClick={() => act(window.api.setup.login())}>Sign in</button>,
          'Opens Claude Code\'s own sign-in in your browser. Needs a Pro, Max, Team, Enterprise or Console account.')}
        {step(3, "Claude Code's first questions", state?.auth.ok ? state.firstQuestions : undefined,
          <button className="primary" disabled={!!running} onClick={() => act(window.api.setup.firstQuestions())}>Answer them</button>,
          FIRST_QUESTIONS_NOTE)}
        {step(4, 'git', found(state?.git),
          <button disabled={!!running} onClick={() => act(window.api.setup.installGit())}>{state?.platform === 'darwin' ? 'Install' : 'Download'}</button>,
          state?.platform === 'darwin' ? "Installs Apple's Command Line Tools, which include git." : 'Opens git-scm.com.')}
        {step(5, 'Session engine (tmux)', found(state?.tmux),
          <button disabled={!!running} onClick={() => act(window.api.setup.installTmux())}>{state?.platform === 'darwin' ? 'Install' : 'How to install'}</button>,
          tmuxNote(state?.platform, !!state?.tmux.brew))}
        <details className="setup-permissions"><summary>What your system may ask, and why</summary><PermissionList /></details>
        {running && <p className="meta">Running in the terminal panel. This re-checks when it finishes.</p>}
        <div className="bar">
          <button onClick={recheck}>Check again</button>
          <span className="grow" />
          {close && <button className={ready ? 'primary' : ''} onClick={close}>{ready ? 'Start' : 'Skip for now'}</button>}
        </div>
        {err && <div className="err">{err}</div>}
      </div>
    </div>
  )
}
