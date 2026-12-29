// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { press } from './press'
import { useCallback, useEffect, useState } from 'react'
import { errText, type CatalogItem, type Role, type Workflow } from './types'
import { CHECKS_HINT, checksLine, checksTitle, FACTORY_HINT, flowSteps, readsOnly, recommend, sessionsLine, stageLines, warnings, type Answers, type RepoGate } from './workflow-guide'
import { SideHead } from './SideHead'
import { Chev } from './icons'
import { ConfirmAct } from '../components/ConfirmAct'

// Workflows (IDE/D21): team setups to start a session with, and your routines (pinned skills).
// Each setup explains itself: how it runs, what it is good and not good for, and what it costs in sessions.
// "Which setup?" picks a built-in from three questions (no Claude call).
// Factories (SIGNOFF-62): setups with stages, listed apart, each stage with the one line saying what it needs.
// Over them, the checks of the open repo(s): what the Gate stage runs, and the session that proposes them.

type Props = {
  workflows: Workflow[]; reload: () => void; trusted: boolean; start: (id: string) => void; openSession: (id: string) => void
  routines: { label: string; item: CatalogItem }[]; run: (c: CatalogItem) => void
}
type Draft = Omit<Workflow, 'builtIn' | 'line'>

const HOW = [
  'Pick a setup and press ▶. That starts the lead session; give it the task.',
  'The lead proposes a split as a decision: which pieces, and who does each.',
  'You approve it (and can drop pieces). The app starts one session per piece.',
  'Each implementer gets its own branch and worktree, so parallel work never overwrites.',
  'When a piece is done, the reviewer reads the diff. Problems come to you as decisions or reviews.',
  'The lead merges passed pieces into its branch, after asking you. Nothing merges or pushes on its own.',
  'A factory adds stages: it starts with a requirement you sign and ends with a result you accept. The app works out the stage; no session can mark one done.'
]

export default function WorkflowsView({ workflows, reload, trusted, start, openSession, routines, run }: Props): React.JSX.Element {
  const [editing, setEditing] = useState<Draft | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const remove = (id: string): void => void window.api.workflows.remove(id).then(reload, (e: unknown) => setErr(errText(e)))
  const [panel, setPanel] = useState<'how' | 'pick' | null>(null) // ⓘ how it works, ? which setup
  const newSetup = (): void => setEditing({ id: '', name: '', description: '', team: [{ role: 'implementer', count: 1, does: '' }, { role: 'reviewer', count: 1, does: 'Reads each diff from the implementers and sends its findings to them to fix. Never edits code.', readsOnly: true }], goodFor: [], notFor: [] })
  if (editing) return <Editor w={editing} done={(saved) => { setEditing(null); if (saved) reload() }} />
  const row = (w: Workflow): React.JSX.Element => (
    <div key={w.id} className={'wf-card' + (open === w.id ? ' on' : '')}>
      <div className="side-item wf-row" {...press(() => setOpen(open === w.id ? null : w.id))} title="Show how it works and when to use it">
        <span className="name"><Chev open={open === w.id} /> {w.name}</span><span className="dir">{w.line}</span>
        <span className="row-acts" onClick={(e) => e.stopPropagation()}>
          <button className="row-act" disabled={!trusted} title={trusted ? 'Start a session with this team' : 'Trust the folder first'} onClick={() => start(w.id)}>▶</button>
          <button className="row-act" title={w.builtIn ? 'Copy and edit' : 'Edit'} onClick={() => setEditing({ id: w.builtIn ? `${w.id}-copy` : w.id, name: w.builtIn ? `${w.name} (copy)` : w.name, description: w.description, team: w.team, goodFor: w.goodFor, notFor: w.notFor, stages: w.stages })}>✎</button>
          {!w.builtIn && <ConfirmAct label="×" title="Delete this team setup" ask={`Delete ${w.name}?`} yes="Delete" no="Keep" className="row-act" run={() => remove(w.id)} />}
        </span>
      </div>
      {open === w.id && <Details w={w} />}
    </div>
  )
  const factories = workflows.filter((w) => w.stages?.length)
  return (
    <div className="side-body">
      <SideHead title="TEAMS" hint="Team setups: several sessions on one task, each on its own branch" actions={[
        { icon: 'info', title: 'How team setups work', on: panel === 'how', onClick: () => setPanel(panel === 'how' ? null : 'how') },
        { icon: 'help', title: 'Which setup should I use? Three questions', on: panel === 'pick', onClick: () => setPanel(panel === 'pick' ? null : 'pick') },
        { icon: 'plus', title: 'New team setup', onClick: newSetup }
      ]} />
      {panel === 'how' && (
        <div className="wf-how">
          <ol>{HOW.map((h) => <li key={h}>{h}</li>)}</ol>
          <div className="meta">Every session uses its own tokens. Roles that edit code need a git repo on a branch; reads-only roles work in any folder.</div>
        </div>
      )}
      {panel === 'pick' && <Picker workflows={workflows} reveal={(id) => { setOpen(id); setPanel(null) }} />}
      <div className="side-group">Team setups</div>
      {workflows.filter((w) => !w.stages?.length).map(row)}
      {factories.length > 0 && <><div className="side-group">Factories</div><div className="meta wf-factory-hint">{FACTORY_HINT}</div><Checks trusted={trusted} open={openSession} /></>}
      {factories.map(row)}
      <div className="side-group">Routines</div>
      {routines.length === 0 && <div className="side-empty">Pin a skill in Skills (✦), e.g. a start-my-day skill, and it shows here.</div>}
      {routines.map((r) => (
        <div key={r.item.name} className="side-item" {...press(() => run(r.item))} title={r.item.invoke}>
          <span className="st">▶</span><span className="name">{r.label}</span>
        </div>
      ))}
      {err && <div className="err">{err}</div>}
    </div>
  )
}

// The checks of each open repo: how many gate commands are set, and "Set up checks", which starts a session that
// reads the repo and proposes them as one card. Starting it is your click; saving them is your approval of the card.
function Checks({ trusted, open }: { trusted: boolean; open: (session: string) => void }): React.JSX.Element | null {
  const [gates, setGates] = useState<RepoGate[]>([])
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => void window.api.gate.status().then((g: RepoGate[]) => { setGates(g); setErr(null) }, (e: unknown) => setErr(errText(e))), [])
  // A gate is saved by a card you answer, so the board changing is when to ask again.
  useEffect(() => { load(); return window.api.board.onChanged(load) }, [load])
  const setUp = (repo: string): void => void window.api.gate.setup(repo).then((session) => { load(); open(session) }, (e: unknown) => setErr(errText(e)))
  if (!gates.length && !err) return null
  return (
    <div className="wf-checks" title={CHECKS_HINT}>
      {gates.map((g) => (
        <div key={g.repo} className="wf-check">
          <span className="name" title={g.repo}>{g.name}</span>
          <span className={'pill ' + (g.commands.length ? 'done' : 'waiting')} title={checksTitle(g)}>{checksLine(g)}</span>
          {g.card
            ? <span className="meta">Gate card {g.card} waits for you</span>
            : <button className="link" disabled={!trusted} onClick={() => setUp(g.repo)}
                title={trusted ? 'Starts a Claude session in this repo. It reads the repo and proposes its checks as one card. Nothing is saved until you approve the card. This uses tokens.' : 'Trust the folder first'}>
                {g.commands.length ? 'Propose a change' : 'Set up checks for this repo'}
              </button>}
        </div>
      ))}
      {err && <div className="err">{err}</div>}
    </div>
  )
}

// A setup shown outside the Workflows tab (a session's proposal card).
export function SetupPreview({ w }: { w: Pick<Workflow, 'description' | 'team' | 'goodFor' | 'notFor' | 'stages'> }): React.JSX.Element {
  return <Details w={w} />
}

// One setup, opened: its purpose, team, stages (a factory), flow, when to use it, cost and warnings.
export function Details({ w }: { w: Pick<Workflow, 'description' | 'team' | 'goodFor' | 'notFor' | 'stages'> }): React.JSX.Element {
  const warn = warnings(w.team)
  return (
    <div className="wf-details">
      {w.description && <p>{w.description}</p>}
      {w.team.length > 0 && (
        <><div className="ctx-h">Team</div><ul>{w.team.map((r) => <li key={r.role}><b>{r.count ?? 'N'} × {r.role}</b>{readsOnly(r) ? ' (reads only)' : ''}: {r.does || <span className="meta">no description yet</span>}</li>)}</ul></>
      )}
      {!!w.stages?.length && (
        <><div className="ctx-h">Stages</div><ol className="wf-stages">{stageLines(w.stages).map((st) => <li key={st.id}><b>{st.name}</b>: {st.line}</li>)}</ol></>
      )}
      <div className="ctx-h">How it runs</div>
      <ol>{flowSteps(w.team, w.stages).map((s) => <li key={s}>{s}</li>)}</ol>
      {w.goodFor.length > 0 && <><div className="ctx-h">Good for</div><ul className="wf-good">{w.goodFor.map((g) => <li key={g}>{g}</li>)}</ul></>}
      {w.notFor.length > 0 && <><div className="ctx-h">Not for</div><ul className="wf-not">{w.notFor.map((g) => <li key={g}>{g}</li>)}</ul></>}
      <div className="meta">Sessions: {sessionsLine(w.team)}{w.team.length ? '. Each one uses its own tokens.' : ''}</div>
      {warn.length > 0 && <ul className="wf-warn">{warn.map((x) => <li key={x}>{x}</li>)}</ul>}
    </div>
  )
}

// "Which setup?": three questions, an answer with the reason, and a link to that setup.
function Picker({ workflows, reveal }: { workflows: Workflow[]; reveal: (id: string) => void }): React.JSX.Element {
  const [a, setA] = useState<Partial<Answers>>({})
  const ask = <K extends keyof Answers>(k: K, label: string, opts: [Answers[K], string][]): React.JSX.Element => (
    <div className="wf-q"><span>{label}</span>
      <div className="mode-toggle">{opts.map(([v, t]) => <button key={v} className={a[k] === v ? 'on' : ''} onClick={() => setA({ ...a, [k]: v })}>{t}</button>)}</div>
    </div>
  )
  const done = a.size && a.parts && a.risk
  const pick = done ? recommend(a as Answers) : null
  const name = pick ? workflows.find((w) => w.id === pick.id)?.name ?? pick.id : ''
  return (
    <div className="wf-pick">
      {ask('size', 'How big is the task?', [['small', 'Small'], ['feature', 'A feature'], ['large', 'Large']])}
      {ask('parts', 'Does it split into parts that do not touch the same files?', [['one', 'No, one piece'], ['independent', 'Yes']])}
      {ask('risk', 'How costly is a mistake?', [['low', 'Low'], ['high', 'High (money, auth, data)']])}
      {pick && (
        <div className="wf-answer">
          <b>Use {name}.</b> {pick.why}
          <button className="link" onClick={() => reveal(pick.id)}>Show {name}</button>
        </div>
      )}
    </div>
  )
}

function Editor({ w, done }: { w: Draft; done: (saved: boolean) => void }): React.JSX.Element {
  const [f, setF] = useState(w)
  const [err, setErr] = useState<string | null>(null)
  const setRole = (i: number, patch: Partial<Role>): void => setF({ ...f, team: f.team.map((r, j) => (j === i ? { ...r, ...patch } : r)) })
  const list = (s: string): string[] => s.split('\n')
  const save = (): void => {
    const id = f.id || f.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    window.api.workflows.save({ ...f, id }).then(() => done(true), (e: unknown) => setErr(errText(e)))
  }
  return (
    <div className="side-body wf-edit">
      <label>Name <input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label>What it is for <input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      <div className="side-group">Team</div>
      <div className="meta">{'The first role gets one session per piece the lead proposes. A role named exactly "reviewer" gets the others\' reports. Reads only: the role never edits code, so it gets no worktree.'}</div>
      {f.team.map((r, i) => (
        <div key={i} className="wf-role">
          <input value={r.role} placeholder="role, e.g. reviewer" onChange={(e) => setRole(i, { role: e.target.value })} />
          <input type="number" min={1} max={10} value={r.count ?? ''} placeholder="N" title="Empty: the parent proposes how many"
            onChange={(e) => setRole(i, { count: e.target.value ? Number(e.target.value) : null })} />
          <button className="row-act" onClick={() => setF({ ...f, team: f.team.filter((_, j) => j !== i) })}>×</button>
          <textarea value={r.does} placeholder="What this role does" onChange={(e) => setRole(i, { does: e.target.value })} />
          <label className="wf-reads" title="Works in the lead's folder, with no branch or worktree">
            <input type="checkbox" checked={readsOnly(r)} onChange={(e) => setRole(i, { readsOnly: e.target.checked })} /> Reads only (no worktree)
          </label>
        </div>
      ))}
      <button className="link" onClick={() => setF({ ...f, team: [...f.team, { role: '', count: 1, does: '' }] })}>＋ Add role</button>
      <div className="meta">Leave the count empty and the parent session proposes how many, once it knows the task.</div>
      <label>Good for (one per line) <textarea value={f.goodFor.join('\n')} placeholder={'e.g. API + frontend + specs for one feature'} onChange={(e) => setF({ ...f, goodFor: list(e.target.value) })} /></label>
      <label>Not for (one per line) <textarea value={f.notFor.join('\n')} placeholder={'e.g. quick fixes'} onChange={(e) => setF({ ...f, notFor: list(e.target.value) })} /></label>
      <div className="side-group">Preview</div>
      <Details w={{ ...f, goodFor: f.goodFor.filter((x) => x.trim()), notFor: f.notFor.filter((x) => x.trim()) }} />
      <div className="bar"><button className="primary" onClick={save}>Save</button><button onClick={() => done(false)}>Cancel</button></div>
      {err && <div className="err">{err}</div>}
    </div>
  )
}
