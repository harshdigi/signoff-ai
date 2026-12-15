// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import { AutonomyEditor } from '../chat/AutonomyEditor'
import { resolve, type Autonomy, type Catalog } from '../chat/autonomy-choice'
import { errText, itemKey, type CatalogItem, type Pin } from './types'
import { MODES, type Mode } from '../chat/modes'
import { CodePre } from './CodeBlock'
import type { Layout } from './simple-layout'

// Settings dialog. Values apply to sessions started after saving (the system prompt is set at start).
type S = { profile: 'developer' | 'product'; preferences: string; autoHandoff: boolean; handoffAt: number; branching: 'main' | 'stacked'; branchTemplate: string; flowDocs: string; nearbySkills: boolean; pins: Pin[]; onOpen: string | null; askTicket: boolean; defaultMode: Mode; tidyDecisions: boolean; speechLocale: string; speechAutoSend: boolean; autonomy: Autonomy; discuss: boolean; idleSuspendMinutes: number; betaGodMode: boolean; keepSessionsOnQuit: boolean; layout: Layout; showNeedNotices: boolean; keepTranscriptCopies: boolean }

// Signoff's copies of conversations (main/transcript-copies.ts): the switch, their size, and Delete copies.
function ConversationCopies({ s, setS }: { s: S; setS: (s: S) => void }): React.JSX.Element {
  const [size, setSize] = useState<number | null>(null)
  const [confirm, setConfirm] = useState(false) // Delete copies asks for a second click
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { window.api.settings.copiesSize().then(setSize, (e: unknown) => setErr(errText(e))) }, [])
  const mb = size === null ? '…' : `${(size / 1024 / 1024).toFixed(1)} MB`
  return (
    <div className="field">
      <div className="label">Conversation copies</div>
      <label className="inline"><input type="checkbox" checked={s.keepTranscriptCopies} onChange={(e) => setS({ ...s, keepTranscriptCopies: e.target.checked })} /> Keep a copy of each conversation</label>
      <div className="meta">Claude Code deletes chats that were not touched for a while; Signoff&apos;s copy keeps them readable here. Copies now use {mb}.</div>
      {!confirm && <div className="bar"><button disabled={!size} onClick={() => setConfirm(true)}>Delete copies</button></div>}
      {confirm && (
        <div className="bar">
          <button className="danger" onClick={() => { setConfirm(false); window.api.settings.clearCopies().then(() => setSize(0), (e: unknown) => setErr(errText(e))) }}>Yes, delete copies</button>
          <button onClick={() => setConfirm(false)}>Keep</button>
        </div>
      )}
      {err && <div className="err">{err}</div>}
    </div>
  )
}

// Voice input (🎤 in the chat): the language, and whether it sends when you stop. Only languages this Mac can
// recognise offline can be picked; the others need their model downloaded in System Settings first.
function VoiceInput({ s, setS }: { s: S; setS: (s: S) => void }): React.JSX.Element {
  const [langs, setLangs] = useState<{ id: string; onDevice: boolean }[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    window.api.speech.languages().then(setLangs, (e: unknown) => setErr(errText(e)))
  }, [])
  const name = (id: string): string => new Intl.DisplayNames(undefined, { type: 'language' }).of(id.replace('_', '-')) ?? id
  return (
    <div className="field">
      <div className="label">Voice input</div>
      <label className="inline">Language{' '}
        <select value={s.speechLocale} onChange={(e) => setS({ ...s, speechLocale: e.target.value })}>
          <option value="">The Mac&apos;s language</option>
          {(langs ?? []).map((l) => <option key={l.id} value={l.id} disabled={!l.onDevice}>{name(l.id)} ({l.id}){l.onDevice ? '' : ': download first'}</option>)}
        </select>
      </label>
      <label className="inline"><input type="checkbox" checked={s.speechAutoSend} onChange={(e) => setS({ ...s, speechAutoSend: e.target.checked })} /> Send the message when I stop talking</label>
      <div className="meta">Hold 🎤 in the chat (slide up to lock) or hold ⌥Space. Recognition runs on this Mac only; audio is never sent anywhere. More languages: System Settings → Keyboard → Dictation.</div>
      {err && <div className="err">{err}</div>}
    </div>
  )
}

export default function Settings({ close, catalog, openShortcuts, showTerminal }: { close: () => void; catalog: CatalogItem[]; openShortcuts: () => void; showTerminal: (id: string, title: string) => void }): React.JSX.Element {
  const [s, setS] = useState<S | null>(null)
  const [autoCat, setAutoCat] = useState<Catalog | null>(null) // the autonomy checklist, for the default below
  useEffect(() => { window.api.autonomy.catalog().then(setAutoCat) }, [])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    window.api.settings.get().then(setS)
  }, [])
  // Fields saved elsewhere (Sensitive areas, the shared funes entry, the default agent) are left out, so a stale copy from when this
  // dialog opened never overwrites a newer save.
  const save = (): void => {
    const form = Object.fromEntries(Object.entries(s as object).filter(([k]) => k !== 'sensitiveRules' && k !== 'funesOriginal' && k !== 'defaultEngine'))
    window.api.settings.save(form).then(() => { window.dispatchEvent(new Event('settings-saved')); close() }, (e: unknown) => setErr(errText(e)))
  }
  return (
    <div className="overlay" onMouseDown={close}>
      <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Settings</h3>
        {!s ? <p className="meta">Loading…</p> : (
          <>
            <div className="field">
              <div className="label">Layout</div>
              {([['simple', 'Simple', 'Sessions, and three tabs per session: Chat, Changes, Questions. The rest is under More ▸ and ⌘K.'],
                ['pro', 'Pro', 'Every tab, side view and switch on screen.']] as const).map(([v, l, d]) => (
                <label key={v} className={'choice' + (s.layout === v ? ' on' : '')}>
                  <input type="radio" checked={s.layout === v} onChange={() => setS({ ...s, layout: v })} />
                  <b>{l}</b><span>{d}</span>
                </label>
              ))}
              <div className="meta">Also in View → Pro layout.</div>
            </div>
            <div className="field">
              <div className="label">Who is deciding?</div>
              {([['developer', 'Developer', 'You read code. Claude asks about design choices too, and you review diffs.'],
                ['product', 'No code context', 'Claude asks only about behaviour, in plain words. It settles code-level choices itself and tells you, with evidence.']] as const).map(([v, l, d]) => (
                <label key={v} className={'choice' + (s.profile === v ? ' on' : '')}>
                  <input type="radio" checked={s.profile === v} onChange={() => setS({ ...s, profile: v })} />
                  <b>{l}</b><span>{d}</span>
                </label>
              ))}
            </div>
            <div className="field">
              <div className="label">Tickets</div>
              <label className="inline"><input type="checkbox" checked={s.askTicket} onChange={(e) => setS({ ...s, askTicket: e.target.checked })} /> Always start a task with a ticket: when there is none, Claude asks whether to create a Jira ticket, use an existing one, or go without</label>
            </div>
            <div className="field">
              <div className="label">Your preferences</div>
              <textarea value={s.preferences} onChange={(e) => setS({ ...s, preferences: e.target.value })}
                placeholder="How Claude should write and work for you, e.g. 'Short sentences. Always cite file:line. Ask before adding dependencies.'" />
            </div>
            <div className="field">
              <div className="label">When a chat's context fills up</div>
              <label className="inline"><input type="checkbox" checked={s.autoHandoff} onChange={(e) => setS({ ...s, autoHandoff: e.target.checked })} /> Continue in a fresh chat by itself, with a handoff note from the board</label>
              <label className="inline">at <input type="number" min={40} max={95} value={s.handoffAt} disabled={!s.autoHandoff} onChange={(e) => setS({ ...s, handoffAt: Number(e.target.value) })} /> % full</label>
            </div>
            <div className="field">
              <div className="label">Branches for ticket subtasks</div>
              <label className="inline"><input type="radio" checked={s.branching === 'main'} onChange={() => setS({ ...s, branching: 'main' })} /> Each subtask from the base branch (independent PRs)</label>
              <label className="inline"><input type="radio" checked={s.branching === 'stacked'} onChange={() => setS({ ...s, branching: 'stacked' })} /> Stacked: each subtask on top of the previous one</label>
              <label className="inline">Branch name <input value={s.branchTemplate} onChange={(e) => setS({ ...s, branchTemplate: e.target.value })} /></label>
              <div className="meta">{'{KEY}'} = the subtask's Jira key (else the ticket's), {'{TICKET}'}, {'{n}'}, {'{slug}'} from the title.</div>
            </div>
            <div className="field">
              <div className="label">Top bar and "when the app opens"</div>
              {s.pins.length === 0 && <div className="meta">Pin skills from the Skills view (✦) to put them on the top bar.</div>}
              {s.pins.map((p, i) => (
                <div key={p.key} className="inline pin-row">
                  <input value={p.label} onChange={(e) => setS({ ...s, pins: s.pins.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                  <span className="meta">{catalog.find((c) => itemKey(c) === p.key)?.invoke ?? p.key}</span>
                  <label className="inline"><input type="radio" name="onopen" checked={s.onOpen === p.key} onChange={() => setS({ ...s, onOpen: p.key })} /> run on open</label>
                  <button onClick={() => setS({ ...s, pins: s.pins.filter((_, j) => j !== i), onOpen: s.onOpen === p.key ? null : s.onOpen })}>Unpin</button>
                </div>
              ))}
              {s.pins.length > 0 && <label className="inline"><input type="radio" name="onopen" checked={!s.onOpen} onChange={() => setS({ ...s, onOpen: null })} /> Run nothing when the app opens</label>}
            </div>
            <div className="field">
              <div className="label">Default mode for new chats</div>
              <select value={s.defaultMode} onChange={(e) => setS({ ...s, defaultMode: e.target.value as Mode })}>
                {MODES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
              </select>
              <div className="meta">New, resumed and team chats start in this mode. To change it for one chat, press ⇧Tab in that chat.</div>
            </div>
            <div className="field">
              <div className="label">Autonomy for new sessions</div>
              <div className="meta">What Claude may decide on your behalf in every new session. Change it for one session from the settings icon in its chat box.</div>
              {autoCat ? <AutonomyEditor catalog={autoCat} value={s.autonomy} change={(c) => setS({ ...s, autonomy: resolve(autoCat, c) })} /> : <div className="meta">Loading…</div>}
            </div>
            <div className="field">
              <div className="label">New sessions start in</div>
              <label className="inline"><input type="radio" checked={!s.discuss} onChange={() => setS({ ...s, discuss: false })} /> Decide: decisions and reviews go on the board</label>
              <label className="inline"><input type="radio" checked={s.discuss} onChange={() => setS({ ...s, discuss: true })} /> Discuss: talk it through in the chat first; nothing is posted</label>
              <div className="meta">Switch one session from Discuss | Decide on its tab bar.</div>
            </div>
            <VoiceInput s={s} setS={setS} />
            <div className="field">
              <div className="label">Decisions the chat settled</div>
              <label className="inline"><input type="checkbox" checked={s.tidyDecisions} onChange={(e) => setS({ ...s, tidyDecisions: e.target.checked })} /> Tidy them up: when a turn ends, ask the session once to close decisions you settled in the chat instead of on the card</label>
              <div className="meta">Costs one short extra turn when there are any. Off: sessions still close them when they notice, without being asked.</div>
            </div>
            <div className="field">
              <div className="label">Idle sessions</div>
              <label className="inline">Suspend a session after <input type="number" min={0} max={240} value={s.idleSuspendMinutes} onChange={(e) => setS({ ...s, idleSuspendMinutes: Number(e.target.value) })} /> minutes with nothing to do (0 = never)</label>
              <div className="meta">Stops Claude and its tools to free memory; the conversation stays. Sending a message, answering one of its decisions or opening its terminal resumes it. Never while a turn or shell command runs, or while it is open on screen.</div>
            </div>
            <div className="field">
              <div className="label">Notices</div>
              <label className="inline"><input type="checkbox" checked={s.showNeedNotices} onChange={(e) => setS({ ...s, showNeedNotices: e.target.checked })} /> Show notices when something needs you</label>
              <div className="meta">A question, a change to review, a permission request, or a session waiting, stuck or ended. In the app while it is in front, else a Mac notification.</div>
            </div>
            <div className="field">
              <div className="label">On quit</div>
              <label className="inline"><input type="checkbox" checked={s.keepSessionsOnQuit} onChange={(e) => setS({ ...s, keepSessionsOnQuit: e.target.checked })} /> Keep sessions running when the app quits (off: they stop); the app attaches to them again when it opens</label>
              <div className="meta">Kept sessions use battery and memory while the app is closed.</div>
            </div>
            <ConversationCopies s={s} setS={setS} />
            <Agents showTerminal={showTerminal} />
            <SensitiveAreas />
            <CodeGraph showTerminal={showTerminal} />
            <TerminalIntegration />
            <div className="field">
              <div className="label">Siri &amp; Shortcuts</div>
              <button onClick={openShortcuts}>Set up voice commands…</button>
            </div>
            <div className="field">
              <div className="label">Skills from nearby folders</div>
              <label className="inline"><input type="checkbox" checked={s.nearbySkills} onChange={(e) => setS({ ...s, nearbySkills: e.target.checked })} /> Load skills, commands and agents from parent and child folders in every Claude session</label>
              <div className="meta">Passed to Claude Code as --add-dir, which also lets Claude read and edit files in those folders. Copies with the same skills as one already added are skipped.</div>
            </div>
            <div className="field">
              <div className="label">Flow docs folder</div>
              <label className="inline"><input value={s.flowDocs} onChange={(e) => setS({ ...s, flowDocs: e.target.value })} placeholder="None: flow features stay off" />
                <button onClick={() => window.api.workspace.pickDir().then((d) => d && setS({ ...s, flowDocs: d }))}>Choose…</button></label>
              <div className="meta">Markdown docs with `path:line` anchors into the code (like Claude Docs). Used for Impact, "docs to update" and stale anchors.</div>
              <DocsTools />
            </div>
            <div className="field">
              <div className="label">Beta</div>
              <label className="inline"><input type="checkbox" checked={s.betaGodMode} onChange={(e) => setS({ ...s, betaGodMode: e.target.checked })} /> God mode (project map)</label>
              <div className="meta">Adds a Map β tab to sessions: a map of the code each session read or changed, built from the code graph and from what Claude records. Switch it off for one session on its tab bar.</div>
            </div>
            <StartFresh />
            <p className="meta about">Signoff AI · written by <a href="https://github.com/harshdigi" target="_blank" rel="noreferrer">harshdigi</a></p>
            <p className="meta">Profile and preferences apply to chats and Claude terminals started after saving.</p>
            <div className="bar"><button className="primary" onClick={save}>Save</button><button onClick={close}>Cancel</button></div>
            {err && <div className="err">{err}</div>}
          </>
        )}
      </div>
    </div>
  )
}

type Plan = { on: boolean; settingsPath: string; launcher: string; before: string; after: string; removed: string[]; added: string[]; prototypeBoard: string | null; shellFile: string | null; shellBlock: string }

// Terminal integration (IDE/D19). Acts at once, not on Save: it changes your Claude Code settings file.
function TerminalIntegration(): React.JSX.Element {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    window.api.integration.plan().then(setPlan, (e: unknown) => setErr(errText(e)))
  }, [])
  const enable = (): void => {
    window.api.integration.enable().then((r: { plan: Plan; copied: Record<string, number> | null }) => {
      setPlan(r.plan)
      setDone(r.copied ? `On. Copied from the prototype board: ${Object.entries(r.copied).map(([k, n]) => `${n} ${k}`).join(', ') || 'nothing new'}.` : 'On.')
    }, (e: unknown) => setErr(errText(e)))
  }
  const undo = (): void => {
    window.api.integration.disable().then((p: Plan) => { setPlan(p); setDone('Off. Your settings are back as they were.') }, (e: unknown) => setErr(errText(e)))
  }
  return (
    <div className="field">
      <div className="label">Claude sessions in your own terminal</div>
      {!plan ? <div className="meta">Loading…</div> : (
        <>
          <div className="meta">
            {plan.on
              ? 'On: Claude sessions you start in any terminal register here and follow the decision protocol.'
              : 'Off: only sessions started in this app are decision-based. Turning it on changes your Claude Code settings as shown; Undo puts them back.'}
          </div>
          {!plan.on && (
            <>
              <ul className="meta">
                {plan.added.map((l) => <li key={l}>Adds hook: {l}</li>)}
                {plan.removed.map((l) => <li key={l}>Removes hook: {l}</li>)}
                <li>Installs {plan.launcher}</li>
                <li>{plan.shellFile ? `Adds a claude wrapper to ${plan.shellFile}: claude runs in a shared session you can also use from this app` : 'Your shell is not zsh or bash: no claude wrapper, so sessions from your terminal are listed but not shared'}</li>
                {plan.prototypeBoard && <li>Copies sessions, decisions and reviews from {plan.prototypeBoard}</li>}
              </ul>
              <details><summary>Show {plan.settingsPath} before and after</summary>
                <div className="before-after"><CodePre code={plan.before} language="json" /><CodePre code={plan.after} language="json" /></div>
              </details>
              {plan.shellFile && <details><summary>Show the block added to {plan.shellFile}</summary><CodePre className="cmd" code={plan.shellBlock} language="shell" /></details>}
            </>
          )}
          <div className="bar">{plan.on ? <button onClick={undo}>Undo terminal integration</button> : <button className="primary" onClick={enable}>Turn on</button>}</div>
        </>
      )}
      {done && <div className="meta">{done}</div>}
      {err && <div className="err">{err}</div>}
    </div>
  )
}

// Reset: two clicks, with what goes and what stays spelled out. The app restarts empty.
function StartFresh(): React.JSX.Element {
  const [sure, setSure] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="field">
      <div className="label">Start fresh</div>
      {!sure ? <button className="danger" onClick={() => setSure(true)}>Reset app…</button> : (
        <>
          <div className="meta">Deletes: all decisions, reviews and approvals; tickets; the sessions list, chat notes and search history; settings, pins and team setups; recent and trusted folders; pasted images. Sessions the app started are stopped.</div>
          <div className="meta">Keeps: your code; Claude Code&apos;s own saved conversations (you can resume them); terminal integration (it has its own Undo); a backup copy of the old data in the app&apos;s data folder.</div>
          <div className="bar"><button className="danger" onClick={() => window.api.reset().catch((e: unknown) => setErr(errText(e)))}>Delete everything and restart</button><button onClick={() => setSure(false)}>Cancel</button></div>
        </>
      )}
      {err && <div className="err">{err}</div>}
    </div>
  )
}

// Generate (or add to) the flow docs from the open folder's code, and check their anchors.
function DocsTools(): React.JSX.Element {
  const [msg, setMsg] = useState<string | null>(null)
  const [broken, setBroken] = useState<{ doc: string; docLine: number; anchor: string; problem: string }[] | null>(null)
  const generate = (): void => void window.api.flows.generate().then(() => setMsg('Started a "Flow docs" session in Sessions. It asks which flows to write before writing anything.'), (e: unknown) => setMsg(errText(e)))
  const verify = (): void => void window.api.flows.verify().then((v) => {
    setBroken(v.broken)
    setMsg(`${v.checked} anchors checked, ${v.broken.length} broken${v.skipped ? `, ${v.skipped} not checked (outside docs-meta.json prefixes)` : ''}.`)
  }, (e: unknown) => setMsg(errText(e)))
  return (
    <div className="docs-tools">
      <div className="bar"><button onClick={generate}>Generate flow docs…</button><button onClick={verify}>Verify anchors</button></div>
      {msg && <div className="meta">{msg}</div>}
      {broken && broken.length > 0 && <ul className="err">{broken.slice(0, 20).map((x) => <li key={`${x.doc}:${x.docLine}:${x.anchor}`}>{x.doc}:{x.docLine} · {x.anchor} · {x.problem}</li>)}{broken.length > 20 && <li>…and {broken.length - 20} more</li>}</ul>}
    </div>
  )
}

// Sensitive areas (SIGNOFF-44-REVIEW/D1): what makes a proposal sensitive, per folder. A folder without its own list
// uses "All folders". Saved on its own, like Claude sessions in your own terminal.
type SRule = { area: string; paths: string[]; words: string[] }
type SRules = { default: SRule[]; folders: Record<string, SRule[]> }
const ALL = ''
function SensitiveAreas(): React.JSX.Element {
  const [rules, setRules] = useState<SRules | null>(null)
  const [base, setBase] = useState<{ suggested: SRule[]; names: Record<string, string> } | null>(null)
  const [folder, setFolder] = useState(ALL)
  const [adding, setAdding] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    window.api.settings.get().then((x: { sensitiveRules: SRules }) => setRules(x.sensitiveRules), (e: unknown) => setMsg(errText(e)))
    window.api.settings.sensitiveSuggested().then(setBase, (e: unknown) => setMsg(errText(e)))
  }, [])
  if (!rules || !base) return <div className="field"><div className="label">Sensitive areas</div><div className="meta">{msg ?? 'Loading…'}</div></div>
  const list = folder === ALL ? rules.default : rules.folders[folder]
  const put = (next: SRule[]): void => setRules(folder === ALL ? { ...rules, default: next } : { ...rules, folders: { ...rules.folders, [folder]: next } })
  const edit = (i: number, key: 'paths' | 'words', text: string): void => put(list.map((r, j) => (j === i ? { ...r, [key]: text.split('\n').map((x) => x.trim()).filter(Boolean) } : r)))
  const save = (): void => {
    window.api.settings.save({ sensitiveRules: rules }).then(() => setMsg('Saved. Applies to the next proposal.'), (e: unknown) => setMsg(errText(e)))
  }
  const addFolder = (): void => {
    const f = adding.trim().replace(/\/+$/, '')
    if (!f) return
    setRules({ ...rules, folders: { ...rules.folders, [f]: rules.default } })
    setFolder(f)
    setAdding('')
  }
  const removeFolder = (): void => {
    setRules({ ...rules, folders: Object.fromEntries(Object.entries(rules.folders).filter(([f]) => f !== folder)) })
    setFolder(ALL)
  }
  return (
    <div className="field">
      <div className="label">Sensitive areas</div>
      <div className="meta">A proposal that touches one of these is never accepted by Claude on its own, and you tick or answer its checklist before accepting. Paths are globs (** any depth); words are patterns matched on added lines.</div>
      <div className="row">
        <select value={folder} onChange={(e) => setFolder(e.target.value)}>
          <option value={ALL}>All folders (default)</option>
          {Object.keys(rules.folders).map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add a folder with its own rules: /path/to/repo" />
        <button className="sm" disabled={!adding.trim()} onClick={addFolder}>Add</button>
        {folder !== ALL && <button className="sm" onClick={removeFolder}>Remove folder</button>}
      </div>
      {list.map((r, i) => (
        <div key={r.area} className="sens-area">
          <b>{base.names[r.area] ?? r.area}</b>
          <div className="row">
            <textarea rows={3} value={r.paths.join('\n')} onChange={(e) => edit(i, 'paths', e.target.value)} placeholder="Paths, one per line" />
            <textarea rows={3} value={r.words.join('\n')} onChange={(e) => edit(i, 'words', e.target.value)} placeholder="Words, one per line" />
          </div>
        </div>
      ))}
      <div className="bar">
        <button className="sm primary" onClick={save}>Save sensitive areas</button>
        <button className="sm" onClick={() => put(base.suggested)}>Reset {folder === ALL ? 'all folders' : 'this folder'} to suggested</button>
        {msg && <span className="meta">{msg}</span>}
      </div>
    </div>
  )
}

// Code graph (SIGNOFF-46-GRAPH): Graphify, installed and built in a terminal you can watch; code-only and local.
function CodeGraph({ showTerminal }: { showTerminal: (id: string, title: string) => void }): React.JSX.Element {
  const [st, setSt] = useState<{ installed: boolean; repo: string | null; built: string | null } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    window.api.graph.state().then(setSt, (e: unknown) => setErr(errText(e)))
  }, [])
  const open = (p: Promise<{ id: string; title: string }>): void => {
    p.then((t) => showTerminal(t.id, t.title), (e: unknown) => setErr(errText(e)))
  }
  return (
    <div className="field">
      <div className="label">Code graph</div>
      <div className="meta">Graphify maps who calls and imports what, so reviews list what else a change touches and sessions can ask instead of grepping. Code only and local: nothing leaves this Mac, and no repo file is changed (its folder is hidden from git locally).</div>
      {!st ? <div className="meta">{err ?? 'Checking…'}</div> : !st.installed ? (
        <div className="bar"><span className="meta">Not installed.</span><button className="sm" onClick={() => open(window.api.graph.install())}>Install (Homebrew uv, then graphifyy)</button></div>
      ) : !st.repo ? (
        <div className="meta">Installed. Open a git repo to build its graph.</div>
      ) : (
        <div className="bar">
          <span className="meta">{st.repo}: {st.built ? `built ${new Date(st.built).toLocaleString()}` : 'no graph yet'}</span>
          <button className="sm" onClick={() => open(window.api.graph.build())}>{st.built ? 'Rebuild graph' : 'Build graph'}</button>
        </div>
      )}
      {err && st && <div className="err">{err}</div>}
    </div>
  )
}

// Agents (SIGNOFF-49): the default for new sessions, and Antigravity's install and sign-in state. A session can still
// pick its own agent in the chat composer before its conversation starts.
function Agents({ showTerminal }: { showTerminal: (id: string, title: string) => void }): React.JSX.Element {
  const [st, setSt] = useState<{ defaultEngine: 'claude' | 'antigravity'; agy: { installed: boolean; signedIn: boolean; detail: string } } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = (): void => {
    window.api.agent.state().then(setSt, (e: unknown) => setErr(errText(e)))
  }
  useEffect(load, [])
  const setDefault = (e: 'claude' | 'antigravity'): void => {
    window.api.settings.save({ defaultEngine: e }).then(load, (x: unknown) => setErr(errText(x)))
  }
  return (
    <div className="field">
      <div className="label">Agent</div>
      {!st ? <div className="meta">{err ?? 'Checking Antigravity…'}</div> : (
        <>
          <label className="inline">New sessions run on{' '}
            <select value={st.defaultEngine} onChange={(e) => setDefault(e.target.value as 'claude' | 'antigravity')}>
              <option value="claude">Claude Code</option>
              <option value="antigravity" disabled={!st.agy.installed}>Antigravity</option>
            </select>
          </label>
          <div className="meta">Each session can pick its own in the chat composer, until its conversation starts. Both follow the same decision protocol, board and reviews.</div>
          <div className="bar">
            <span className="meta">Antigravity: {!st.agy.installed ? 'not installed (install the Antigravity app, which adds agy)' : st.agy.signedIn ? `signed in · ${st.agy.detail}` : `not signed in (${st.agy.detail})`}</span>
            {st.agy.installed && !st.agy.signedIn && <button className="sm" onClick={() => window.api.agent.signIn().then((t) => showTerminal(t.id, t.title), (e: unknown) => setErr(errText(e)))}>Sign in</button>}
            <button className="sm" onClick={load}>Check again</button>
          </div>
        </>
      )}
      {err && st && <div className="err">{err}</div>}
    </div>
  )
}
