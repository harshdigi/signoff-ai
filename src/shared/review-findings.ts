// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createHash } from 'crypto'
import { BoardError, now, postDecision, queueMessage, touchSession } from './board'
import type { Signed } from './autonomy'
import type { ReportLines } from './gate'
import type { Store } from '../main/store'

// The review loop of a team (SIGNOFF-62, step 2): the reviewer's findings go straight to the implementer.
// - The reviewer records findings on a piece (an implementer's session) and sends them as one board message.
//   Nobody else gets it: not the lead, not you.
// - The implementer answers each one: fixed, or disagrees with a reason. The reviewer closes, reopens or withdraws.
// - MAX_ROUNDS rounds at most. What is still not agreed after that goes to you as one card with both positions
//   (ESCALATION_ITEM). Only your answer in the app rules on it; the app applies the ruling and tells both.
// - Who may do what is checked here, from the store: only a reviewer of the piece's team records, closes, reopens
//   and withdraws; only the piece's own session answers.
export const MAX_ROUNDS = 2
// The card that puts a disagreement to you. Never settled by a session (shared/proof.ts YOURS_ALONE; it is no
// autonomy item, so nothing hands it to Claude).
export const ESCALATION_ITEM = 'review.escalation'
export const ESCALATION_KIND = 'findings'
export const ESCALATION_OPTIONS = ['Reviewer is right :: the implementer fixes it', 'Implementer is right :: the finding is withdrawn', 'Neither :: with your comment']

export type FindingState = 'open' | 'fixed' | 'disputed' | 'closed' | 'withdrawn'
export type Finding = {
  id: number; piece: string; reviewer: string; round: number; file: string; line: number | null; text: string; state: FindingState
  reply: string | null; elsewhere: string | null; sent_at: string | null; escalation: string | null; ruling: string | null; created_at: string; updated_at: string
}
type Member = { id: string; title: string | null; role: string | null; parent_id: string | null; ticket: string | null }

const need = (cond: unknown, msg: string): void => {
  if (!cond) throw new BoardError(msg)
}
const member = (db: Store, id: string): Member => {
  const s = db.prepare('SELECT id, title, role, parent_id, ticket FROM sessions WHERE id = ?').get(id) as Member | undefined
  need(s, `no session ${id}`)
  return s!
}
const name = (s: Member): string => s.title || s.id.slice(0, 8)
const finding = (db: Store, id: number): Finding => {
  const f = db.prepare('SELECT * FROM review_findings WHERE id = ?').get(id) as Finding | undefined
  need(f, `no finding #${id}`)
  return f!
}
export const findingsOf = (db: Store, piece: string): Finding[] => db.prepare('SELECT * FROM review_findings WHERE piece = ? ORDER BY id').all(piece) as Finding[]
export const findingPlace = (f: Pick<Finding, 'file' | 'line'>): string => (f.line === null ? f.file : `${f.file}:${f.line}`)
const plural = (n: number): string => `${n} finding${n === 1 ? '' : 's'}`

// The reviewer of a piece: a session with the role reviewer, in the same team as the implementer's session.
const REVIEWER_ONLY = 'signoff finding add, send, close, reopen and withdraw are for the reviewer in a team'
function reviewerOf(db: Store, reviewer: string, piece: string): { r: Member; p: Member } {
  const r = member(db, reviewer)
  need(r.role === 'reviewer' && r.parent_id, REVIEWER_ONLY)
  const p = member(db, piece)
  need(p.parent_id === r.parent_id && p.role && p.role !== 'reviewer', `${piece} is not an implementer in this team`)
  return { r, p }
}

// Rounds sent to the implementer so far. A finding that waits to be sent (sent_at NULL: new, or reopened) carries
// the round it will go out in, so the rounds before that one were sent.
const roundsSent = (db: Store, piece: string): number =>
  (db.prepare('SELECT COALESCE(MAX(CASE WHEN sent_at IS NULL THEN round - 1 ELSE round END), 0) AS n FROM review_findings WHERE piece = ?').get(piece) as { n: number }).n
const set = (db: Store, id: number, fields: Partial<Finding>): Finding => {
  const cols = Object.keys(fields).map((k) => `${k} = @${k}`).join(', ')
  db.prepare(`UPDATE review_findings SET ${cols}, updated_at = @updated_at WHERE id = @id`).run({ ...fields, updated_at: now(), id })
  return finding(db, id)
}

// "app/order.rb:12" or "app/order.rb" (the whole file).
export function parsePlace(at: string): { file: string; line: number | null } {
  const m = /^(.+?):(\d+)$/.exec(at.trim())
  const file = (m ? m[1] : at.trim()).replace(/^\.\//, '')
  need(file, '--at is <file:line>, or <file> for the whole file')
  return { file, line: m ? Number(m[2]) : null }
}

// ---- the reviewer -----------------------------------------------------------------------------------------------
// changed: the files the piece's branch changed (the caller reads git). A finding names one of them, or says why
// another file counts.
export function addFinding(db: Store, reviewer: string, p: { of: string; at: string; text: string; elsewhere?: string | null; changed: string[] }): Finding {
  reviewerOf(db, reviewer, p.of)
  const { file, line } = parsePlace(p.at)
  need(p.text.trim(), 'say what is wrong: --text "..."')
  const elsewhere = p.elsewhere?.trim() || null
  need(p.changed.includes(file) || elsewhere, `${file} is not a file this piece changed (${p.changed.length ? p.changed.slice(0, 8).join(', ') + (p.changed.length > 8 ? `, and ${p.changed.length - 8} more` : '') : 'it changed none'}). Name one of them, or say why this file counts: --elsewhere "<why>"`)
  const t = now()
  const { lastInsertRowid } = db.prepare('INSERT INTO review_findings (piece, reviewer, round, file, line, text, elsewhere, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(p.of, reviewer, roundsSent(db, p.of) + 1, file, line, p.text.trim(), elsewhere, t, t)
  return finding(db, Number(lastInsertRowid))
}

const messageLines = (list: Finding[]): string[] => list.flatMap((f) => [
  `#${f.id} ${findingPlace(f)}${f.elsewhere ? ` (not changed by you: ${f.elsewhere})` : ''}`,
  ...f.text.split('\n').map((l) => `   ${l}`)
])
const ANSWER_HOW = 'signoff finding answer --id N --fixed "<what changed>" or --disagree "<why>"'

// Sends what is open and not sent yet to the implementer, as one message. Past MAX_ROUNDS it goes to the user instead.
export type SendOutcome = { round: number; sent: Finding[] } | { escalated: string }
export function sendFindings(db: Store, reviewer: string, of: string): SendOutcome {
  const { r, p } = reviewerOf(db, reviewer, of)
  const unsent = findingsOf(db, of).filter((f) => f.state === 'open' && !f.sent_at)
  need(unsent.length, `nothing to send for ${of}: record a finding first (signoff finding add), or reopen one`)
  const round = roundsSent(db, of) + 1
  if (round > MAX_ROUNDS) return { escalated: escalate(db, reviewer, of) }
  return db.transaction(() => {
    const t = now()
    for (const f of unsent) db.prepare('UPDATE review_findings SET round = ?, sent_at = ?, updated_at = ? WHERE id = ?').run(round, t, t, f.id)
    queueMessage(db, of, [
      `Review findings on your piece "${name(p)}", round ${round} of ${MAX_ROUNDS}, from reviewer ${name(r)} (${r.id}): ${plural(unsent.length)}.`,
      ...messageLines(unsent),
      `Answer each one: ${ANSWER_HOW}. Then commit and run signoff done again.`,
      ...(round === MAX_ROUNDS ? ['This is the last round: what is still not agreed after it goes to the user.'] : [])
    ].join('\n'), `session ${reviewer}`)
    // The piece is not finished after all.
    touchSession(db, of, { state: 'working', note: `review findings, round ${round}` })
    return { round, sent: findingsOf(db, of).filter((f) => unsent.some((u) => u.id === f.id)) }
  })()
}

function ofReviewer(db: Store, reviewer: string, id: number): Finding {
  const f = finding(db, id)
  reviewerOf(db, reviewer, f.piece)
  return f
}

// The fix is good.
export function closeFinding(db: Store, reviewer: string, id: number): Finding {
  const f = ofReviewer(db, reviewer, id)
  need(f.state === 'fixed', `finding #${id} is ${f.state}: only one the implementer answered as fixed is closed${f.state === 'disputed' ? ' (to accept its point: signoff finding withdraw)' : ''}`)
  return set(db, id, { state: 'closed' })
}

// The fix is not good, or the reviewer does not accept the implementer's point. It goes out with the next send.
// After MAX_ROUNDS a reopened disagreement goes to the user at once.
export function reopenFinding(db: Store, reviewer: string, id: number, text: string): { finding: Finding; escalated: string | null } {
  const f = ofReviewer(db, reviewer, id)
  need(f.state === 'fixed' || f.state === 'disputed', `finding #${id} is ${f.state}: only one the implementer answered is reopened`)
  need(text.trim(), 'say what is still wrong: --text "..."')
  return db.transaction(() => {
    const sent = roundsSent(db, f.piece)
    set(db, id, { state: 'open', sent_at: null, round: sent + 1, text: `${f.text}\nReopened: ${text.trim()}` })
    const escalated = f.state === 'disputed' && sent >= MAX_ROUNDS ? escalate(db, reviewer, f.piece) : null
    return { finding: finding(db, id), escalated }
  })()
}

// The reviewer drops it: it was wrong, or the implementer's point holds.
export function withdrawFinding(db: Store, reviewer: string, id: number, text: string): Finding {
  const f = ofReviewer(db, reviewer, id)
  need(f.state === 'open' || f.state === 'fixed' || f.state === 'disputed', `finding #${id} is already ${f.state}`)
  need(text.trim(), 'say why it is withdrawn: --text "..."')
  return set(db, id, { state: 'withdrawn', text: `${f.text}\nWithdrawn: ${text.trim()}` })
}

// ---- the implementer --------------------------------------------------------------------------------------------
export function answerFinding(db: Store, implementer: string, id: number, a: { fixed?: string; disagree?: string }): Finding {
  const f = finding(db, id)
  need(f.piece === implementer, `finding #${id} is not on your piece: only the session whose piece it is on answers it`)
  need(f.sent_at, `finding #${id} was not sent to you yet`)
  need(f.state === 'open' || f.state === 'fixed' || f.state === 'disputed', `finding #${id} is ${f.state}: nothing to answer`)
  const [fixed, disagree] = [a.fixed?.trim(), a.disagree?.trim()]
  need(!!fixed !== !!disagree, `one of --fixed "<what changed>" or --disagree "<why>"`)
  need(!f.ruling || fixed, `the user ruled on finding #${id} (${f.escalation}): fix it, then answer with --fixed`)
  const words = fixed ? `Fixed: ${fixed}` : `Disagrees: ${disagree}`
  // An earlier reply stays under a reopened finding; an answer changed before the reviewer looked replaces it.
  const earlier = f.state === 'open' && f.reply ? `${f.reply}\nThen: ` : ''
  return set(db, id, { state: fixed ? 'fixed' : 'disputed', reply: `${earlier}${words}` })
}

// Sent findings the implementer has not answered: a piece is not handed over again while there are any.
export const unansweredFindings = (db: Store, piece: string): Finding[] => findingsOf(db, piece).filter((f) => f.state === 'open' && f.sent_at)

// For the hand-over message: what the reviewer now has to look at.
export function answeredLine(db: Store, piece: string): string | null {
  const answered = findingsOf(db, piece).filter((f) => f.state === 'fixed' || f.state === 'disputed')
  return answered.length ? `Findings answered: ${answered.map((f) => `#${f.id} ${f.state}`).join(', ')} (signoff finding list --of ${piece}).` : null
}

// ---- reading ----------------------------------------------------------------------------------------------------
// - The implementer: the findings sent to it. The reviewer and the lead: those of their team (of: one piece).
export function findingLines(db: Store, session: string, of?: string): string[] {
  const s = member(db, session)
  const team = s.role && s.parent_id ? s.parent_id : s.id
  const mine = s.role && s.parent_id && s.role !== 'reviewer'
  const pieces = mine ? [s.id] : (db.prepare("SELECT id FROM sessions WHERE parent_id = ? AND role IS NOT NULL AND role != 'reviewer'").all(team) as { id: string }[]).map((x) => x.id)
  need(!of || pieces.includes(of), `${of} is not a piece ${mine ? 'of yours' : 'in this team'}`)
  return pieces.filter((p) => !of || p === of).flatMap((p) => findingsOf(db, p)).filter((f) => !mine || f.sent_at).flatMap((f) => [
    `#${f.id} [${f.state}${f.sent_at ? '' : ', not sent'}] round ${f.round}  ${findingPlace(f)}${mine ? '' : `  (piece ${f.piece})`}`,
    ...f.text.split('\n').map((l) => `   ${l}`),
    ...(f.reply ? f.reply.split('\n').map((l) => `   > ${l}`) : []),
    ...(f.ruling ? [`   The user ruled (${f.escalation}): ${f.ruling}`] : [])
  ])
}

// Counts by state, the rounds sent, and the card that waits on the user (null: none).
export type FindingsFact = Record<FindingState, number> & { round: number; escalation: string | null }
export function findingsFactOf(db: Store, piece: string): FindingsFact {
  const all = findingsOf(db, piece)
  const count = (s: FindingState): number => all.filter((f) => f.state === s).length
  return { open: count('open'), fixed: count('fixed'), disputed: count('disputed'), closed: count('closed'), withdrawn: count('withdrawn'), round: roundsSent(db, piece), escalation: openEscalation(db, piece)?.id ?? null }
}

// Why the piece cannot be passed yet; null when every finding is closed or withdrawn.
export function whyFindingsStopPass(db: Store, piece: string): string | null {
  const left = findingsOf(db, piece).filter((f) => f.state === 'open' || f.state === 'fixed' || f.state === 'disputed')
  if (!left.length) return null
  const words = (f: Finding): string => (f.state === 'fixed' ? 'fixed, not closed yet' : f.state === 'open' && !f.sent_at ? 'open, not sent' : f.state)
  return `${plural(left.length)} not settled: ${left.map((f) => `#${f.id} ${words(f)}`).join(', ')}. Close, reopen or withdraw each one (signoff finding close | reopen | withdraw), and send what is open (signoff finding send)`
}

// ---- escalation -------------------------------------------------------------------------------------------------
type EscalationItem = { piece: string; reviewer: string; findings: number[]; digest: string }
type EscalationRow = { id: string; number: string; item: string | null }
const digestOf = (draft: string): string => createHash('sha256').update(draft.trim()).digest('hex')
function openEscalation(db: Store, piece: string): EscalationRow | undefined {
  const rows = db.prepare("SELECT id, number, item FROM decisions WHERE kind = ? AND status = 'open'").all(ESCALATION_KIND) as EscalationRow[]
  return rows.find((d) => d.item && (JSON.parse(d.item) as EscalationItem).piece === piece)
}

// The card's text, built from the rows: each finding with the reviewer's words and the implementer's reply.
export function escalationText(piece: string, title: string, list: Finding[]): string {
  // Each later line (a reopen, a second reply) on its own line under the first: two spaces end a Markdown line.
  const under = (text: string): string => text.split('\n').join('  \n  ')
  return [
    `Piece "${title}" (session ${piece}). ${MAX_ROUNDS} review rounds are used up, and these are not agreed:`,
    ...list.flatMap((f, i) => ['', `**${i + 1}. \`${findingPlace(f)}\`** (finding #${f.id})`, '', `- **Reviewer:** ${under(f.text)}`, `- **Implementer:** ${f.reply ? under(f.reply) : 'no reply (raised after the last round)'}`])
  ].join('\n')
}

// One card for the piece, under the lead's ticket: every finding that is still open or disputed.
// - A card of this piece that still waits is rebuilt in place, so there is one card per disagreement, not per finding.
function escalate(db: Store, reviewer: string, piece: string): string {
  const { r, p } = reviewerOf(db, reviewer, piece)
  const lead = member(db, r.parent_id!)
  need(lead.ticket, `the lead session ${lead.id} has no ticket, and a card for the user needs one: signoff register --ticket <KEY> in the lead session`)
  const list = findingsOf(db, piece).filter((f) => f.state === 'open' || f.state === 'disputed')
  need(list.length, `no finding of ${piece} is open or disputed`)
  return db.transaction(() => {
    const waiting = openEscalation(db, piece)
    let number = waiting?.number
    for (let n = (db.prepare('SELECT COUNT(*) AS n FROM decisions WHERE ticket = ? AND kind = ?').get(lead.ticket!.toUpperCase(), ESCALATION_KIND) as { n: number }).n + 1; !number; n++) {
      if (!db.prepare('SELECT 1 FROM decisions WHERE id = ?').get(`${lead.ticket!.toUpperCase()}/F${n}`)) number = `F${n}`
    }
    const draft = escalationText(piece, name(p), list)
    const id = postDecision(db, {
      ticket: lead.ticket!, number, session: reviewer, level: 'ask', item: ESCALATION_ITEM, draft, options: ESCALATION_OPTIONS,
      question: `Review of "${name(p)}": the reviewer and the implementer do not agree on ${plural(list.length)}. Who is right?`,
      context: ['The app posted this from the review record; neither session can answer it.', 'Your answer applies to every finding below. For a mix, choose Neither and say which is which.']
    })
    const item: EscalationItem = { piece, reviewer, findings: list.map((f) => f.id), digest: digestOf(draft) }
    db.prepare('UPDATE decisions SET kind = ?, item = ? WHERE id = ?').run(ESCALATION_KIND, JSON.stringify(item), id)
    for (const f of list) db.prepare('UPDATE review_findings SET escalation = ?, ruling = NULL, updated_at = ? WHERE id = ?').run(id, now(), f.id)
    if (!waiting) queueMessage(db, piece, `You and the reviewer do not agree on ${plural(list.length)} after ${MAX_ROUNDS} rounds: the user decides (${id}). Wait for the ruling before you change those parts: ${list.map((f) => `#${f.id}`).join(', ')}.`, 'board', id)
    return id
  })()
}

// The user answered an escalation card: the ruling is applied to its findings and both sessions are told.
// - signed: the answer is the user's own, signed by the app (main/signer.ts). Anything else applies nothing.
// - Returns the sessions to wake. A decision that is no escalation card: nothing, an empty list.
export function applyRuling(db: Store, decision: string, signed: Signed): string[] {
  const d = db.prepare('SELECT kind, item, status, answer, draft, autonomy_item FROM decisions WHERE id = ?').get(decision) as { kind: string | null; item: string | null; status: string; answer: string | null; draft: string | null; autonomy_item: string | null } | undefined
  if (!d || d.kind !== ESCALATION_KIND) return []
  need(d.status === 'answered' && d.answer, `${decision} is not answered`)
  need(signed(decision), `${decision}: only the user's own answer in Signoff AI rules on review findings`)
  const item = JSON.parse(d.item ?? '{}') as EscalationItem
  // The card must still read as the app posted it: a session cannot reword it and have you rule on something else.
  need(d.autonomy_item === ESCALATION_ITEM && digestOf(d.draft ?? '') === item.digest, `${decision} was changed after the app posted it, so the answer rules on nothing. The reviewer sends the findings again (signoff finding send) and the app posts the card afresh.`)
  const answer = d.answer!.trim()
  const side = /^reviewer is right/i.test(answer) ? 'reviewer' : /^implementer is right/i.test(answer) ? 'implementer' : 'neither'
  const comment = answer.replace(/^neither\b[\s:,.-]*/i, '').trim()
  const list = item.findings.map((id) => db.prepare("SELECT * FROM review_findings WHERE id = ? AND escalation = ? AND ruling IS NULL AND state IN ('open', 'disputed')").get(id, decision) as Finding | undefined).filter((f): f is Finding => !!f)
  if (!list.length) return []
  const ids = list.map((f) => `#${f.id}`).join(', ')
  const t = now()
  return db.transaction(() => {
    if (side === 'implementer') {
      for (const f of list) db.prepare("UPDATE review_findings SET state = 'withdrawn', ruling = ?, updated_at = ? WHERE id = ?").run('the implementer is right: withdrawn', t, f.id)
      queueMessage(db, item.piece, `The user ruled on ${decision}: you are right. ${plural(list.length)} withdrawn (${ids}); nothing to change for them.`, 'board', decision)
      queueMessage(db, item.reviewer, `The user ruled on ${decision}: the implementer is right. The app withdrew ${ids}. Pass the piece when nothing else is open.`, 'board', decision)
    } else {
      const ruling = side === 'reviewer' ? 'the reviewer is right: the implementer fixes it' : `the user's own ruling: ${comment || '(no comment given)'}`
      // Delivered by this message, in no new round.
      for (const f of list) db.prepare("UPDATE review_findings SET state = 'open', ruling = ?, sent_at = ?, updated_at = ? WHERE id = ?").run(ruling, t, t, f.id)
      const what = side === 'reviewer' ? 'the reviewer is right' : comment ? `neither side as it stands. Their ruling: ${comment}` : 'neither side, with no comment: ask them in the chat what should happen'
      queueMessage(db, item.piece, [`The user ruled on ${decision}: ${what}.`, `Do that for each of these, answer it with signoff finding answer --id N --fixed "<what changed>", commit, then run signoff done again:`, ...messageLines(list)].join('\n'), 'board', decision)
      queueMessage(db, item.reviewer, `The user ruled on ${decision}: ${what}. The implementer was told to act on ${ids}. Close each when it is done as ruled (signoff finding close --id N).`, 'board', decision)
      touchSession(db, item.piece, { state: 'working', note: `ruling on ${decision}` })
    }
    return [item.piece, item.reviewer]
  })()
}

// ---- for the result report (a seam: the report calls this, nothing here writes) ----------------------------------
// Per piece that was reviewed. checks: under "Checks run". notVerified: under "Not verified".
export function findingsReportLines(db: Store, pieces: { id: string; title: string }[]): ReportLines {
  const out: ReportLines = { checks: [], notVerified: [] }
  for (const p of pieces) {
    const all = findingsOf(db, p.id)
    if (!all.length) continue
    const f = findingsFactOf(db, p.id)
    const ruled = all.filter((x) => x.ruling).length
    out.checks.push(`Review, "${p.title}": ${plural(all.length)} in ${f.round} round${f.round === 1 ? '' : 's'}: ${f.closed} closed, ${f.withdrawn} withdrawn${ruled ? `, ${ruled} ruled on by you` : ''}`)
    for (const x of all.filter((y) => y.state === 'open' || y.state === 'fixed' || y.state === 'disputed'))
      out.notVerified.push(`"${p.title}": finding #${x.id} (${findingPlace(x)}) is ${x.state === 'fixed' ? 'answered as fixed, and the reviewer has not confirmed it' : x.state === 'disputed' ? 'disputed by the implementer' : 'open'}`)
  }
  return out
}
