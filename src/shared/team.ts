// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { answer, BoardError, postDecision, queueMessage, touchSession } from './board'
import { gateLine, passedInStore, recordHandOver, whyGateStops, type GateFact } from './gate'
import { answeredLine, findingsFactOf, MAX_ROUNDS, unansweredFindings, whyFindingsStopPass } from './review-findings'
import type { Store } from '../main/store'
import { checkWorkflow, getWorkflow, listWorkflows, readsOnly, saveWorkflow, teamLine, type WorkflowInput } from '../main/workflows'

// Teams (IDE/D22): a session started with a team setup splits its task into child sessions.
// - The lead proposes the split as a decision (kind 'split'); you approve it, optionally dropping pieces.
// - The app then starts one session per piece.
// - Children report back with `signoff done`, which messages the lead and the reviewers.
// - A piece that edits code is handed over only on a commit the gate is green on (shared/gate.ts), and passed only
//   when the reviewer's findings are settled too (shared/review-findings.ts). SIGNOFF-62, step 2.

export type Piece = { title: string; task: string; role: string }
type Row = { id: string; title: string | null; ticket: string | null; branch: string | null; base_branch: string | null; cwd: string | null; workflow: string | null; role: string | null; parent_id: string | null; state: string; archived: number }

const need = (cond: unknown, msg: string): void => {
  if (!cond) throw new BoardError(msg)
}
const session = (db: Store, id: string): Row => {
  const s = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Row | undefined
  need(s, `no session ${id}`)
  return s!
}
const children = (db: Store, parent: string): Row[] =>
  db.prepare("SELECT * FROM sessions WHERE parent_id = ? AND archived = 0 AND state != 'done' AND role IS NOT NULL").all(parent) as Row[]
const name = (s: Row): string => s.title || s.id.slice(0, 8)

// The lead's proposal. Pieces get `role` (default: the setup's first role). Roles with a fixed count that are not
// the pieces' role (e.g. 1 reviewer) are added once each.
export function proposeSplit(db: Store, p: { session: string; ticket: string; number: string; pieces: { title: string; task: string }[]; role?: string }): string {
  const lead = session(db, p.session)
  need(lead.workflow, 'this session has no team setup; start one from Workflows to split work')
  need(p.pieces.length, 'give at least one --piece "Title :: what to do"')
  const w = getWorkflow(db, lead.workflow!)
  const role = p.role ?? w.team[0]?.role
  need(role && w.team.some((r) => r.role === role), `${role} is not a role in ${w.name} (${w.team.map((r) => r.role).join(', ')})`)
  const fixed = w.team.filter((r) => r.role !== role && r.count !== null).flatMap((r) => Array.from({ length: r.count! }, () => ({ title: r.role, task: r.does, role: r.role })))
  const pieces: Piece[] = [...p.pieces.map((x) => ({ title: x.title.trim(), task: x.task.trim(), role: role! })), ...fixed]
  need(pieces.every((x) => x.title && x.task), 'each piece needs a title and a task: "Title :: what to do"')
  const id = postDecision(db, {
    ticket: p.ticket, number: p.number, session: p.session,
    question: `Start ${pieces.length} sessions for this task (${w.name}: ${teamLine(w)})?`,
    options: ['Start them', 'Not now'], recommend: 'Start them'
  })
  db.prepare("UPDATE decisions SET kind = 'split', item = ? WHERE id = ?").run(JSON.stringify({ pieces }), id)
  return id
}

// What the app starts when you approve: the kept pieces, if they fit under the cap. Nothing is written.
export function startPlan(db: Store, decision: string, keep: number[]): { lead: Row; pieces: Piece[] } {
  const d = db.prepare('SELECT session_id, kind, item, status FROM decisions WHERE id = ?').get(decision) as { session_id: string; kind: string | null; item: string | null; status: string } | undefined
  need(d && d.kind === 'split', `${decision} is not a split`)
  need(d!.status === 'open', `${decision} is already ${d!.status}`)
  const all = (JSON.parse(d!.item!) as { pieces: Piece[] }).pieces
  const pieces = keep.map((i) => all[i]).filter(Boolean)
  need(pieces.length, 'keep at least one piece, or answer "Not now"')
  const lead = session(db, d!.session_id)
  return { lead, pieces }
}

// After the app started them: answer the split, and tell the lead who is doing what.
export function recordStarted(db: Store, decision: string, started: { session: string; piece: Piece }[]): void {
  const lines = started.map((s) => `- ${s.piece.role} "${s.piece.title}": session ${s.session}`)
  answer(db, decision, `Started ${started.length}:\n${lines.join('\n')}`, 'user (app)')
}

// Whether a role reads only, from the lead's setup as it is now (so a split proposed before the role was marked
// still follows the mark). A setup that no longer exists falls back to the name rule (readsOnly, workflows.ts).
export function roleReadsOnly(db: Store, workflow: string | null, role: string): boolean {
  try {
    if (workflow) return readsOnly(getWorkflow(db, workflow).team.find((r) => r.role === role) ?? { role })
  } catch {
    // deleted setup: name rule
  }
  return readsOnly({ role })
}

// The first message a child gets.
export const pieceMessage = (p: Piece): string => `Your piece: ${p.title}\n\n${p.task}`

// Context for the startup hook: how a lead splits work, or what a child's role is and how it reports.
export function teamBrief(db: Store, id: string): string[] {
  const s = session(db, id)
  if (s.role && s.parent_id) {
    const lead = session(db, s.parent_id)
    const team = children(db, lead.id).filter((c) => c.id !== s.id)
    const lines = [
      `## Your role: ${s.role} in a team`,
      `Lead session: ${name(lead)} (${lead.id}). Your piece is your first message. Others in the team:`,
      ...(team.length ? team.map((c) => `- ${c.role} "${name(c)}" (${c.id})`) : ['- none yet'])
    ]
    if (s.role === 'reviewer') {
      lines.push(
        'Implementers each work in their own worktree; each `signoff done` report reaches you as a board message with the branch, the folder and what the gate said (the app runs the repo\'s gate commands on the commit first).',
        `Review a piece with: git -C <folder> diff ${lead.branch ?? '<lead branch>'}...HEAD (a piece is handed over with everything committed). Never edit code yourself.`,
        'Record each finding; do not post findings to the board: signoff finding add --of <its session id> --at <file:line> --text "<what is wrong>" (a file the piece did not change: add --elsewhere "<why it counts>"). Then signoff finding send --of <its session id>: the implementer gets them as one message, nobody else does.',
        `After its next signoff done: signoff finding close --id N (the fix is good), reopen --id N --text "<what is still wrong>" or withdraw --id N --text "<why>" (you accept its point), then send again. ${MAX_ROUNDS} rounds at most; after that the app puts what is not agreed to the user, with both positions.`,
        'When a piece is good: signoff pass --of <its session id> --summary "<why>". That tells the lead to merge it. It is refused while a finding is not closed or withdrawn, or the gate is not green on the piece\'s current commit.'
      )
    } else if (!s.base_branch && roleReadsOnly(db, lead.workflow, s.role)) {
      lines.push(
        `Your role reads only (SIGNOFF-40-TEAMS/D1): you work in the lead's folder, ${s.cwd}, with no branch of your own. Do not edit files there.`,
        'To suggest a code change, write it as a diff in a temp file and post it with signoff propose.',
        'When your piece is finished, run: signoff done --summary "<what you found>". That tells the lead and the reviewer.'
      )
    } else {
      if (s.base_branch) lines.push(`You work in your own worktree, ${s.cwd}, on branch ${s.branch}, cut from ${s.base_branch}. Other team members cannot see your changes until they are merged.`)
      lines.push(
        'When your piece is finished and checked, commit it on your branch (ask first, as for any commit), then run: signoff done --summary "<what you did>". The app first runs the repo\'s gate commands on that commit; this can take minutes, and running it again joins the same run. Green (or no gate set): the lead and the reviewer are told. Red: you get the failing output and nobody is told; fix, commit, run it again.',
        `The reviewer's findings reach you as one board message. Answer each: signoff finding answer --id N --fixed "<what changed>" or --disagree "<why>" (signoff finding list shows them), then commit and run signoff done again. ${MAX_ROUNDS} rounds at most; after that the user decides.`
      )
    }
    return lines
  }
  if (s.workflow && s.workflow !== 'solo') {
    const w = getWorkflow(db, s.workflow)
    return [
      `## Your team: ${w.name} (${teamLine(w)})`,
      ...w.team.map((r) => `- ${r.role}${r.count === null ? ' (you propose how many)' : ` x${r.count}`}${readsOnly(r) ? ' (reads only)' : ''}: ${r.does}`),
      'You lead. Once the task is clear, propose the split: signoff split --ticket <KEY> --id D<n> --piece "Title :: what to do" (one --piece per piece of work).',
      `The user approves it and the app starts one session per piece. Do not start sessions yourself. Their reports reach you as board messages.`,
      'Roles that edit code work in their own worktrees and branches, cut from yours; reads-only roles work in your folder. When the reviewer passes a piece (a pass means no finding is open and the gate is green on its commit, or the message says no gate is set), merge its branch into yours: merging makes a commit, so ask first (signoff post --action consent --item lock.merge). After the merge, remove its worktree: git worktree remove <folder>.'
    ]
  }
  return []
}

// A team member whose role edits code: its piece goes through the gate. False for anything else.
export function gateApplies(db: Store, id: string): boolean {
  const s = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Row | undefined
  if (!s?.role || !s.parent_id) return false
  return !roleReadsOnly(db, session(db, s.parent_id).workflow, s.role)
}

// The members of a lead's team, finished ones too (the Review loop list, the result report).
export type TeamPiece = { id: string; title: string; role: string; state: string; editsCode: boolean }
export function piecesOf(db: Store, lead: string): TeamPiece[] {
  const l = session(db, lead)
  return (db.prepare('SELECT * FROM sessions WHERE parent_id = ? AND archived = 0 AND role IS NOT NULL ORDER BY started_at, rowid').all(lead) as Row[])
    .map((c) => ({ id: c.id, title: name(c), role: c.role!, state: c.state, editsCode: !roleReadsOnly(db, l.workflow, c.role!) }))
}

// Before the gate runs: what stops a hand-over whatever the gate says. Throws; returns nothing.
export function checkHandOver(db: Store, id: string, summary: string): void {
  const s = session(db, id)
  need(s.role && s.parent_id, 'signoff done is for sessions in a team (started from a split)')
  need(summary.trim(), 'say what you did: signoff done --summary "..."')
  const open = unansweredFindings(db, id)
  need(!open.length, `answer each finding before signoff done: ${open.map((f) => `#${f.id}`).join(', ')} (signoff finding answer --id N --fixed "<what changed>" or --disagree "<why>")`)
}

// A child finished its piece: mark it done, tell the lead and the reviewers.
// - gate: where the piece's gate stands on its commit, as the app found it (main/gate-runner.ts); null for a role
//   that reads only, which has no gate.
// - A piece that edits code is handed over only when the gate is green, or the repo has none set (said in the message).
export function finishPiece(db: Store, id: string, summary: string, gate: GateFact | null): string[] {
  checkHandOver(db, id, summary)
  const s = session(db, id)
  const edits = gateApplies(db, id)
  if (edits) {
    need(gate, 'this piece edits code, and only Signoff AI runs its gate: run signoff done with the app open')
    const stops = whyGateStops(gate!)
    need(!stops, `${stops}: the piece is not handed over`)
    if (gate!.state === 'green') need(passedInStore(db, id, gate!.sha), `the store has no passed gate run on commit ${gate!.sha}: the piece is not handed over`)
  }
  const told = edits ? ` ${gateLine(gate!)}.` : ''
  const answered = answeredLine(db, id)
  const text = `${s.role} "${name(s)}" (${s.id}) finished${s.branch ? ` on branch ${s.branch}` : ''}${s.cwd ? ` in ${s.cwd}` : ''}: ${summary.trim()}${/[.!?]$/.test(summary.trim()) || !told ? '' : '.'}${told}${answered ? ` ${answered}` : ''}`
  const to = [s.parent_id!, ...children(db, s.parent_id!).filter((c) => c.role === 'reviewer' && c.id !== s.id).map((c) => c.id)]
  db.transaction(() => {
    touchSession(db, id, { state: 'done', note: summary.trim().slice(0, 200) })
    if (edits && (gate!.state === 'green' || gate!.state === 'not set')) recordHandOver(db, id, gate!)
    for (const t of to) queueMessage(db, t, text, `session ${s.id}`)
  })()
  return to
}

// The reviewer passed a piece: tell the lead it can merge that branch.
// - Refused while a finding of the piece is open, fixed but not closed, or disputed.
// - gate: as for finishPiece, on the commit the piece is on now. Refused unless it is green, or none is set.
export function passPiece(db: Store, reviewer: string, of: string, summary: string, gate: GateFact | null): string {
  const r = session(db, reviewer)
  need(r.role === 'reviewer' && r.parent_id, 'signoff pass is for the reviewer in a team')
  const p = session(db, of)
  need(p.parent_id === r.parent_id && p.role !== 'reviewer', `${of} is not an implementer in this team`)
  const findings = whyFindingsStopPass(db, of)
  need(!findings, `not passed: ${findings}`)
  const edits = gateApplies(db, of)
  if (edits) {
    need(gate, 'this piece edits code, and only Signoff AI knows where its gate stands: run signoff pass with the app open')
    const stops = whyGateStops(gate!)
    need(!stops, `not passed: ${stops}`)
  }
  const lead = session(db, r.parent_id!)
  const f = findingsFactOf(db, of)
  const reviewed = f.closed + f.withdrawn ? `no finding is open (${f.closed} closed, ${f.withdrawn} withdrawn)` : 'no findings'
  queueMessage(db, lead.id, `reviewer passed ${p.role} "${name(p)}" (${p.id}): ${summary.trim() || 'no notes'}. ${edits ? `${gateLine(gate!)}; ` : ''}${reviewed}. Merge branch ${p.branch} into ${lead.branch ?? 'your branch'} when ready (ask first: merging makes a commit), then remove its worktree ${p.cwd}.`, `session ${r.id}`)
  return lead.id
}

// ---- team setups from a session (signoff team) ----------------------------------------------------------------
// A session can make itself the lead of a team without the Workflows screen:
// - use: an existing setup (the user still approves the split that follows, so this needs no approval itself);
// - propose: a new setup, as a decision the user approves on the board; approving saves it and makes this session its lead.

// Each setup with what it is good for and not for, in its own words: Claude judges from these whether to suggest one
// (resources/protocol.md, "Suggest a team setup"). No rule in the code decides it (SIGNOFF-77).
export const setupLines = (db: Store): string[] => listWorkflows(db).flatMap((w) => [
  `${w.id}  ${w.name}: ${teamLine(w)}${w.stages?.length ? ', runs as a factory job' : ''}${w.builtIn ? ' (built in)' : ''}`,
  ...(w.goodFor.length ? [`    good for: ${w.goodFor.join('; ')}`] : []),
  ...(w.notFor.length ? [`    not for: ${w.notFor.join('; ')}`] : [])
])

export function leadWith(db: Store, id: string, workflow: string): string[] {
  session(db, id)
  need(listWorkflows(db).some((w) => w.id === workflow), `no team setup ${workflow}; signoff team list shows them`)
  db.prepare('UPDATE sessions SET workflow = ? WHERE id = ?').run(workflow === 'solo' ? null : workflow, id)
  return teamBrief(db, id)
}

export function proposeTeam(db: Store, p: { session: string; ticket: string; number: string; setup: WorkflowInput }): string {
  session(db, p.session)
  try {
    checkWorkflow(p.setup)
  } catch (e) {
    throw new BoardError((e as Error).message)
  }
  need(!listWorkflows(db).some((w) => w.id === p.setup.id), `a team setup ${p.setup.id} already exists; use it (signoff team use --workflow ${p.setup.id}) or pick another --name`)
  const w = { ...p.setup, goodFor: p.setup.goodFor ?? [], notFor: p.setup.notFor ?? [] }
  const id = postDecision(db, {
    ticket: p.ticket, number: p.number, session: p.session,
    question: `Create the team setup "${w.name}" (${teamLine({ ...w, builtIn: false })}) and lead it from this session?`,
    context: [w.description, ...w.team.map((r) => `${r.count ?? 'N'} x ${r.role}: ${r.does}`)].filter((x) => x.trim()),
    options: ['Create and use :: saves the setup in Workflows and makes this session its lead; the split still waits for you', 'Not now'],
    recommend: 'Create and use'
  })
  db.prepare("UPDATE decisions SET kind = 'team', item = ? WHERE id = ?").run(JSON.stringify(w), id)
  return id
}

// The user approved a proposed setup: save it, make the proposing session its lead, and tell that session.
export function adoptTeam(db: Store, decision: string): string {
  const d = db.prepare('SELECT session_id, kind, item, status FROM decisions WHERE id = ?').get(decision) as { session_id: string; kind: string | null; item: string | null; status: string } | undefined
  need(d && d.kind === 'team', `${decision} is not a team setup proposal`)
  need(d!.status === 'open', `${decision} is already ${d!.status}`)
  const saved = saveWorkflow(db, JSON.parse(d!.item!) as WorkflowInput)
  db.transaction(() => {
    answer(db, decision, `Create and use: saved "${saved.name}" in Workflows; this session leads it`, 'user (app)')
    const brief = leadWith(db, d!.session_id, saved.id)
    queueMessage(db, d!.session_id, [`The user created the team setup "${saved.name}" and made you its lead.`, ...brief].join('\n'), 'board')
  })()
  return saved.id
}
