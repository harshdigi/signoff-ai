// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { keys } from '../ide/platform'
import { useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import Rich from './Rich'
import CodeRef from '../ide/CodeRef'
import { act } from './useBoard'
import { Linked } from './Refs'
import { unpack } from './unpack'
import { split2 } from './option'
import { SetupPreview } from '../ide/Workflows'
import type { Workflow } from '../ide/types'
import { ago, forLater, forProduct, label, onYou, time, type BoardState, type Change, type Decision, type Review, type ThreadEntry } from './types'
import { CodeDiff, CodeLine, CodePre } from '../ide/CodeBlock'
import { Menu } from '../ide/Menu'
import { useColoredLines } from '../ide/use-colored-lines'
import { languageForPath } from '../ide/languages'
import { Chev, Icon } from '../ide/icons'
import { PLAIN, usePlainWords } from '../ide/plain-words'
import { fileStatus, sensitiveFiles, signOff } from './review-card'
import { AddonCardSections } from '../addons/AddonParts'
import { ConfirmAct } from '../components/ConfirmAct'
import { approveTarget, asksComment, consentWords, decisionStamp, evidenceSummary, firstPick, isRecommended, optionClick, optionKey, optionLetter, optionNames, recommendedOption, reviewStamp, tagged, withComment, type OptionAct } from './sign-off'
import { useConfirmBeforeSignOff } from './sign-off-context'
import { HeldLine } from './HeldLine'
import { heldAnswers, useHeldAnswer } from './use-held-answer'
import { Flag, PointTag, Seal, SignLine } from './SignParts'

// The session a card came from, as a link to its chat. A session no longer on the board stays plain text.
function SessionLink({ b, id }: { b: BoardState; id: string | null }): React.JSX.Element {
  const s = b.sessions.find((x) => x.id === id)
  if (!s) return <>{label(s)}</>
  return <button className="link sess-link" title="Open this session's chat" onClick={() => window.dispatchEvent(new CustomEvent('open-session', { detail: s.id }))}>↗ {label(s)}</button>
}

const who = (b: BoardState, t: ThreadEntry): string => (t.who === 'you' ? 'You' : t.who === 'board' ? 'Signoff AI' : label(b.sessions.find((s) => s.id === t.who)))

// A decision's thread, fetched when opened and again when its count changes (the board sends only the count).
function DecisionThread({ b, d }: { b: BoardState; d: Decision }): React.JSX.Element {
  const [entries, setEntries] = useState<ThreadEntry[]>([])
  useEffect(() => {
    let alive = true
    window.api.board.thread(d.id).then((t: ThreadEntry[]) => alive && setEntries(t))
    return () => { alive = false }
  }, [d.id, d.thread_count])
  return <Thread b={b} entries={entries} session={d.session} />
}

function Thread({ b, entries, session }: { b: BoardState; entries: ThreadEntry[]; session: string | null }): React.JSX.Element {
  return <>{entries.map((t, i) => (
    <div key={i} className={t.who === 'you' ? 'msg' : 'reply'}>
      <div className="row"><b>{who(b, t)}{t.verdict ? ` (${t.verdict})` : ''}</b><span className="meta">{time(t.at)}</span></div>
      <Rich text={t.text} session={session} />
    </div>
  ))}</>
}

// The code lines behind one piece of evidence, read from the decision's session folder.
function Evidence({ d, item, show }: { d: Decision; item: string; show: boolean }): React.JSX.Element {
  const [ref, note] = split2(item)
  const [open, setOpen] = useState(show)
  const [snip, setSnip] = useState<{ file: string; from: number; to: number; lines: { n: number; text: string }[] } | null | undefined>(undefined)
  const colored = useColoredLines(snip?.lines.map((l) => l.text) ?? [], snip ? languageForPath(snip.file) : null)
  useEffect(() => {
    if (open && snip === undefined && d.session) void window.api.evidence(d.session, ref).then(setSnip, () => setSnip(null))
  }, [open, snip, d.session, ref])
  return (
    <div className="ev2">
      {/* One row per place: the file's name, its lines, and what they show; click to see the code under it. */}
      <button className="ev-row" onClick={() => setOpen(!open)} title={`${ref}: show or hide the code`}>
        <Chev open={open} /><span className="fn">{ref.replace(/:[\d-]+$/, '').split('/').pop()}</span>
        {/:(\d+(?:-\d+)?)$/.exec(ref) && <span className="meta">{/-/.test(/:([\d-]+)$/.exec(ref)![1]) ? 'lines' : 'line'} {/:([\d-]+)$/.exec(ref)![1].replace('-', '–')}</span>}
        {note && <span className="ev-note">{note}</span>}
      </button>
      {open && snip && <pre className="snip">{snip.lines.map((l, i) => <div key={l.n} className={l.n >= snip.from && l.n <= snip.to ? 'hit' : ''}><span className="ln">{l.n}</span><CodeLine html={colored?.[i]} text={l.text} /></div>)}</pre>}
      {open && snip === null && <div className="meta">Could not show this code (no line number, or the file is not in the session folder).</div>}
    </div>
  )
}

export function DecisionCard({ d, b, refresh, onRun, startOpen }: { d: Decision; b: BoardState; refresh: () => void; onRun?: (d: Decision) => void; startOpen?: boolean }): React.JSX.Element {
  const [text, setText] = useState('')
  const [panel, setPanel] = useState<'other' | 'ask' | 'product' | null>(null)
  const [ask, setAsk] = useState('')
  const [productNote, setProductNote] = useState('')
  const [allContext, setAllContext] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const open = d.status === 'open'
  // A settled card (answered, applied, withdrawn) folds to one line; click it to see everything again.
  const [shown, setShown] = useState(open || !!startOpen)
  // Open when this card was first drawn: once it settles on screen, its stamp lands (once).
  const [sawOpen] = useState(open)
  const [codeOpen, setCodeOpen] = useState(false)
  const run = async (fn: () => Promise<unknown>): Promise<void> => setErr(await act(fn, refresh))
  // A team lead's proposed split (IDE/D22): pieces you can drop before starting them.
  const split = d.kind === 'split' && d.item ? (JSON.parse(d.item) as { pieces: Piece[] }).pieces : null
  // A session's proposed team setup (signoff team propose): shown in full, approved with one click.
  const team = d.kind === 'team' && d.item ? (JSON.parse(d.item) as Omit<Workflow, 'builtIn' | 'line'>) : null
  const q = unpack(d.question)
  const context = [...(d.context ?? []), ...q.points]
  const recWhy = d.recommend ? split2(d.recommend)[1] : null
  const isRec = (name: string): boolean => isRecommended(name, d.recommend)
  const names = optionNames(d.options)
  const recommended = recommendedOption(d.options, d.recommend)
  const recShown = !!recommended
  const plain = !d.action && !split && !team // an ordinary question: pick an option or say something else
  // An approval's two answers. A requirement and a result card (SIGNOFF-62) say what they are, and turn-down takes a comment.
  const words = consentWords(d.kind)
  // Signing (sign-off.ts). confirm off (the default): a click on an option answers. On: it selects, Approve answers.
  const confirm = useConfirmBeforeSignOff()
  const [picked, setPicked] = useState<string | null | undefined>(undefined) // undefined: not touched yet
  const selected = picked === undefined ? firstPick(confirm, recommended) : picked
  // "Neither" on a review disagreement asks for your words first (sign-off.ts asksComment).
  const answer = async (text: string): Promise<void> => (asksComment(d.kind, text) ? setPanel('other') : run(() => window.api.board.answer(d.id, text)))
  // One click answers (confirm off): the answer is held a few seconds with Undo (held-answer.ts). With confirm on you
  // already picked and then approved, so it goes at once.
  const held = useHeldAnswer(d.id)
  const holding = open && !!held && held.state !== 'failed'
  const answerOption = (text: string): void => {
    if (confirm || asksComment(d.kind, text)) return void answer(text)
    heldAnswers.hold(d.id, text, () => act(() => window.api.board.answer(d.id, text), refresh))
  }
  const take = (a: OptionAct): void => { if (holding) return; if ('answer' in a) answerOption(a.answer); else setPicked(a.select) }
  const approve = open && plain ? approveTarget(confirm, selected, recommended) : null
  const optionEls = useRef<(HTMLDivElement | null)[]>([])
  // Keys on an option: ↑ ↓ move, Enter / Space / ⌘Enter sign per the setting. Handled keys stop here, so the
  // walkthrough's own Enter does not also fire. Keys typed on a link inside the option are left to it.
  const optionKeyDown = (e: React.KeyboardEvent, i: number): void => {
    if (e.target !== e.currentTarget) return
    const a = optionKey({ key: e.key, meta: e.metaKey || e.ctrlKey }, i, names, confirm, selected)
    if (!a) return
    e.preventDefault()
    e.stopPropagation()
    if (!('move' in a)) return take(a)
    optionEls.current[a.move]?.focus()
    if (confirm) setPicked(names[a.move])
  }
  // ⌘Enter anywhere on an open card, unless you are typing: the same as its Approve button.
  const cardKeyDown = (e: React.KeyboardEvent): void => {
    if (!open || holding || e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.defaultPrevented) return
    if (['TEXTAREA', 'INPUT', 'SELECT'].includes((e.target as HTMLElement).tagName)) return
    const text = d.action === 'consent' ? words.yes : approve
    if (!text) return
    e.preventDefault()
    e.stopPropagation()
    if (d.action === 'consent') void answer(text)
    else answerOption(text)
  }
  const splitPick = useSplitPick(split)
  const stamp = decisionStamp(d)
  const land = sawOpen && !open
  const how = ({ chat: 'decided in the chat', board: 'answered here', terminal: 'answered in the terminal' } as Record<string, string>)[d.answered_by ?? ''] ?? `via ${d.answered_by}`
  const plainWords = usePlainWords() // Simple: plain words, the id as small grey text; Pro: null
  if (!shown) return (
    <button className="card card-line" data-decision={d.id} data-tour={`decision:${d.id}`} onClick={() => setShown(true)} title="Show the whole decision">
      <Seal kind={stamp?.kind ?? 'none'} />
      {plainWords ? <span className="id">{plainWords.decision} <span className="plain-id">{d.id.split('/').pop()}</span></span> : <span className="id">{d.id.split('/').pop()}</span>}<span className="line-q">{q.lead}</span>
      <span className="line-a">{d.status === 'withdrawn' ? `withdrawn: ${d.withdrawn_reason ?? ''}` : d.answer}</span>
      <span className="meta">{d.status === 'withdrawn' ? '' : how}</span>
    </button>
  )
  return (
    <div className={'card decision' + (open ? ' open' : '') + (forProduct(d) ? ' parked' : forLater(d) ? ' later' : '') + (stamp ? ` settled ${stamp.kind}` : '')} data-decision={d.id} data-tour={`decision:${d.id}`} tabIndex={open ? -1 : undefined} data-needs-you={onYou(d) || undefined} onKeyDown={cardKeyDown}>
      <div className="meta card-meta">
        {/* The flag marks what waits on you: not a card parked with the product team or set aside for later. */}
        {onYou(d) && <Flag>Sign here</Flag>}
        {plainWords ? <>{plainWords.decision} <span className="plain-id">{d.id}</span></> : d.id} · <SessionLink b={b} id={d.session} /> · <span title={time(d.created_at)}>{ago(d.created_at)}</span>
        {!open && <span className={'pill ' + d.status}>{d.status}</span>}
        {words.label ? <span className="pill card-kind">{words.label}</span> : d.action && <span className="pill">{plainWords ? plainWords.action[d.action] : d.action}</span>}
        {forProduct(d) && <span className="pill product" title={d.product_note ?? ''}>Waiting on product</span>}
        {forLater(d) && <span className="pill later">Later</span>}
        {d.level !== 'ask' && <span className={'pill level-' + d.level} title={d.level === 'inform' ? 'Claude decided this because the code already settles it' : 'Implementation detail, only logged'}>{plainWords ? plainWords.level[d.level] : d.level === 'inform' ? 'Claude decided' : 'auto'}</span>}
        {d.refs.map((r) => <span key={r} className="chip" title={b.decisions.find((x) => x.id === r)?.question}>↳ {r}</span>)}
        {!open && <button className="link" onClick={() => setShown(false)}>Fold</button>}
      </div>
      <div className="q dq"><Linked text={q.lead} ticket={d.ticket} session={d.session} /></div>
      {context.length > 0 && (
        <ul className="card-ctx">
          {(allContext ? context : context.slice(0, 3)).map((c, i) => {
            const t = tagged(c)
            return <li key={i} className={t.tag ?? undefined}><PointTag t={t} /><span><Linked text={t.text} ticket={d.ticket} session={d.session} />{t.source && <span className="meta"> · {t.source}</span>}</span></li>
          })}
          {context.length > 3 && !allContext && <li className="more-li"><button className="link" onClick={() => setAllContext(true)}>Show {context.length - 3} more</button></li>}
        </ul>
      )}
      <AddonCardSections decision={{ id: d.id, question: d.question, options: d.options, status: d.status, session: d.session, answer: d.answer }} />
      {forProduct(d) && (
        <div className="product-note"><b>Sent to product</b> <span className="meta">{time(d.product_at)}</span><div>{d.product_note}</div>
          <button onClick={() => run(() => window.api.board.backFromProduct(d.id))} title="Product answered elsewhere, or it no longer needs them">Back to me</button></div>
      )}
      {d.draft && words.label && <SignedText label={words.label} text={d.draft} waiting={open} />}
      {d.draft && !words.label && (
        <div className="draft"><div className="row"><span className="ctx-h">Exact text</span><span className="grow" /><button onClick={() => void navigator.clipboard.writeText(d.draft!)}>Copy</button></div><Rich text={d.draft} clampAt={30} session={d.session} /></div>
      )}
      {d.options.length > 0 && plain && (
        <div className="opts" role={open && confirm ? 'radiogroup' : undefined} aria-label={open && confirm ? q.lead : undefined}>
          {d.options.map((o, i) => {
            const [name, what] = split2(o)
            const chosen = (!!d.answer && (d.answer === o || d.answer === name)) || (holding && held.text === name)
            const rec = isRec(name)
            const on = open && confirm && selected === name
            // Tab reaches every option when a click answers; with Approve it reaches the selected one (else the first).
            const tabStop = !confirm || on || (!selected && i === 0)
            return (
              // A whole option is the control: click it to answer (or, with Approve on, to select it).
              <div key={o} ref={(el) => { optionEls.current[i] = el }} className={'opt' + (rec ? ' rec-opt' : '') + (chosen ? ' chosen' : '') + (open ? ' pick' : '') + (on ? ' on' : '')}
                role={open ? (confirm ? 'radio' : 'button') : undefined} aria-checked={open && confirm ? on : undefined} tabIndex={open ? (tabStop ? 0 : -1) : undefined}
                title={open ? `${confirm ? 'Select' : 'Choose'}: ${name}` : undefined} onClick={open ? () => take(optionClick(confirm, name)) : undefined} onKeyDown={open ? (e) => optionKeyDown(e, i) : undefined}>
                {open && confirm ? <span className="opt-radio" aria-hidden="true" /> : <span className="opt-letter" aria-hidden="true">{optionLetter(i)}</span>}
                <div className="opt-head">{open && confirm && <span className="opt-key" aria-hidden="true">{optionLetter(i)}</span>}<b><Linked text={name} ticket={d.ticket} session={d.session} /></b>{rec && <span className="suggests"><Icon name="spark" />Claude suggests</span>}{chosen && <span className="pill answered">chosen</span>}</div>
                {what && <div className="opt-what"><Linked text={what} ticket={d.ticket} session={d.session} /></div>}
                {rec && (recWhy || d.if_wrong) && <div className="opt-why">{recWhy && <><b>Why:</b> <Linked text={recWhy} ticket={d.ticket} session={d.session} /></>}{recWhy && d.if_wrong ? ' · ' : ''}{d.if_wrong && <><b>If wrong:</b> {d.if_wrong}</>}</div>}
              </div>
            )
          })}
        </div>
      )}
      {d.recommend && !recShown && <div className="rec"><b>Recommended:</b> <Linked text={recWhy ?? d.recommend} ticket={d.ticket} session={d.session} /></div>}
      {d.if_wrong && !recShown && <div className="ifwrong"><b>If wrong:</b> {d.if_wrong}</div>}
      {d.evidence.length > 0 && (
        <div className={'file-box code-box' + (codeOpen ? ' open' : '')}>
          {/* One folded row: the first place and how many more. Opened: a row per place, each with its code. */}
          <button className="code-head" aria-expanded={codeOpen} onClick={() => setCodeOpen(!codeOpen)} title={codeOpen ? 'Hide the places' : 'Show the code this question is about'}>
            <Chev open={codeOpen} /><b>Code it refers to</b><span className="grow" /><span className="fn code-sum">{evidenceSummary(d.evidence)}</span>
          </button>
          {codeOpen && d.evidence.map((e) => <Evidence key={e} d={d} item={e} show={d.evidence.length === 1} />)}
        </div>
      )}
      {d.command && <CodePre className="cmd" code={d.command} language="shell" />}
      {d.status === 'withdrawn' && (
        <div className="msg"><b>Withdrawn:</b> {d.withdrawn_reason}{' '}
          <button onClick={() => run(() => window.api.board.reopen(d.id))} title="Open it again; its session is told to wait for your answer">Reopen</button></div>
      )}
      {d.answer && <div className="answer"><b>{d.level === 'ask' ? 'Answer:' : 'Decided:'}</b> {d.answer}<div className="meta">{time(d.answered_at)} · {how}</div></div>}
      <Delivery d={d} b={b} run={run} />
      {d.level !== 'ask' && (d.status === 'answered' || d.status === 'applied') && (
        <details className="ask">
          <summary>Object to this</summary>
          <textarea value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="What should happen instead? It goes back to the session as an open question." />
          <button onClick={() => run(async () => { await window.api.board.object(d.id, ask); setAsk('') })}>Object</button>
        </details>
      )}
      {open && split && <SplitPieces pieces={split} pick={splitPick} />}
      {team && <SetupPreview w={team} />}
      {panel === 'other' && !holding && (
        <div className="file-ask">
          <div className="meta">{words.comment ?? (d.options.length ? 'None of these? Say what you want instead. Words, code, or both.' : 'Your answer. Words, code, or both.')}</div>
          <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} />
          <div className="bar"><button className="sm primary" disabled={!text.trim()} onClick={() => run(async () => { await window.api.board.answer(d.id, words.comment ? withComment(words.no, text) : text); setPanel(null) })}>{words.comment ? `${words.no} and tell Claude` : 'Send to Claude'}</button>
            <button className="sm" onClick={() => setPanel(null)}>Cancel</button></div>
        </div>
      )}
      {panel === 'ask' && (
        <div className="file-ask">
          <DecisionThread b={b} d={d} />
          <textarea autoFocus value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Ask anything about this decision" />
          <div className="bar"><button className="sm primary" disabled={!ask.trim()} onClick={() => run(async () => { await window.api.board.ask(d.id, ask); setAsk('') })}>Ask</button>
            <button className="sm" onClick={() => setPanel(null)}>Close</button><span className="meta">The session answers here once it reads its board messages.</span></div>
        </div>
      )}
      {panel !== 'ask' && d.thread_count > 0 && <button className="link thread-link" onClick={() => setPanel('ask')}>{d.thread_count} message{d.thread_count === 1 ? '' : 's'} about this</button>}
      {panel === 'product' && (
        <div className="file-ask">
          <div className="meta">What do you need from the product team? It stops counting as waiting on you; the session parks it.</div>
          <textarea autoFocus value={productNote} onChange={(e) => setProductNote(e.target.value)} placeholder="e.g. Confirm whether expired links should still show the amount." />
          <div className="bar"><button className="sm primary" disabled={!productNote.trim()} onClick={() => run(async () => { await window.api.board.forProduct(d.id, productNote); setProductNote(''); setPanel(null) })}>Mark open for product</button>
            <button className="sm" onClick={() => setPanel(null)}>Cancel</button></div>
        </div>
      )}
      {/* Every card ends in the sign line. Open: the ways to answer, the one that signs on the right. Settled: who, when, the stamp. */}
      {(open || stamp) && (
        <div className="sign">
          <SignLine stamp={stamp} land={land} hint={!plain || approve || !d.options.length ? undefined : confirm ? 'pick an option, then approve' : 'pick an option to sign off'} />
          {holding && <HeldLine id={d.id} held={held} />}
          {open && !holding && (
            <div className="bar sign-acts">
              {plain && d.options.length > 0 && <button className="sm" title="None of these: say what you want instead" onClick={() => setPanel(panel === 'other' ? null : 'other')}><Icon name="pen" />Something else…</button>}
              {d.action === 'consent' && (words.comment
                ? <button className="sm danger" title={words.comment} onClick={() => setPanel(panel === 'other' ? null : 'other')}><Icon name="close" />{words.no}…</button>
                : <button className="sm danger" onClick={() => void answer(words.no)}><Icon name="close" />{words.no}</button>)}
              {d.action === 'terminal' && <>
                <button className="sm" onClick={() => navigator.clipboard.writeText(d.command || '')}>Copy</button>
                <button className="sm" onClick={() => void answer('Done: I ran it myself')}>I ran it myself</button>
              </>}
              {(team || split) && <button className="sm" onClick={() => void answer('Not now')}>Not now</button>}
              <button className="sm ghost" onClick={() => setPanel(panel === 'ask' ? null : 'ask')}><Icon name="chat" />Ask Claude</button>
              <Menu className="more-wrap" align="right" trigger={({ toggle }) => (
                <button className="sm ghost" title="Later · Open for product · Dismiss" aria-label="More: Later, Open for product, Dismiss" onClick={toggle}>⋯</button>
              )}>
                {forLater(d)
                  ? <div onClick={() => run(() => window.api.board.bringBack(d.id))}>Bring back <span className="meta">to Waiting on you</span></div>
                  : !forProduct(d) && <div onClick={() => run(() => window.api.board.setAside(d.id))}>Later <span className="meta">not now; answer it from {PLAIN.needsYou}</span></div>}
                {plain && !forProduct(d) && <div onClick={() => setPanel('product')}>Open for product…</div>}
                <div onClick={() => run(() => window.api.board.withdraw(d.id, 'made moot by another answer'))}>Dismiss <span className="meta">you can reopen it from the history</span></div>
              </Menu>
              <span className="grow" />
              {plain && !d.options.length && <button className="primary" onClick={() => setPanel(panel === 'other' ? null : 'other')}><Icon name="pen" />Answer…</button>}
              {plain && d.options.length > 0 && (approve
                ? <button className="primary" title={`Sign off: ${approve}`} onClick={() => answerOption(approve)}><Icon name="pen" />Approve {optionLetter(names.indexOf(approve))}<kbd>{keys('⌘⏎')}</kbd></button>
                : confirm && <button className="primary" disabled title="Pick an option first"><Icon name="pen" />Approve</button>)}
              {d.action === 'consent' && <button className="primary" onClick={() => void answer(words.yes)}><Icon name="pen" />{words.yes}<kbd>{keys('⌘⏎')}</kbd></button>}
              {d.action === 'terminal' && onRun && <button className="primary" onClick={() => onRun(d)}>Run in its terminal</button>}
              {team && <button className="primary" onClick={() => run(async () => { await window.api.workflows.adopt(d.id); window.dispatchEvent(new Event('workflows-changed')) })}>Create and use</button>}
              {split && <button className="primary" disabled={!splitPick.keep.length || splitPick.starting} onClick={() => void splitPick.start(d.id, run)}>{splitPick.starting ? 'Starting…' : `Start ${splitPick.keep.length} session${splitPick.keep.length === 1 ? '' : 's'}`}</button>}
            </div>
          )}
        </div>
      )}
      {open && held?.state === 'failed' && <div className="err">Your answer was not sent: {held.error}</div>}
      {err && <div className="err">{err}</div>}
    </div>
  )
}

// The text of a requirement or a result card: Markdown, with its lists and code as written.
// - waiting: the card still waits for you. Your signature will cover this text (shared/proof.ts), so all of it shows.
// - Settled: a long one folds, and opens with one click.
const SIGNED_TEXT_FOLD = 1600
function SignedText({ label, text, waiting }: { label: string; text: string; waiting: boolean }): React.JSX.Element {
  const long = !waiting && text.length > SIGNED_TEXT_FOLD
  const [whole, setWhole] = useState(false)
  return (
    <div className="draft signed-text">
      <div className="row"><span className="ctx-h">{label}</span><span className="grow" /><button onClick={() => void navigator.clipboard.writeText(text)}>Copy as Markdown</button></div>
      <div className={'md report' + (long && !whole ? ' clamp' : '')}><Markdown remarkPlugins={[remarkGfm]} components={{ strong: StatusWord }}>{text}</Markdown></div>
      {long && <button className="link" onClick={() => setWhole(!whole)}>{whole ? 'Show less' : 'Show all of it'}</button>}
    </div>
  )
}

// "Met", "Not met" and "Not verified" in a report carry their colour too; the word itself always says it.
const STATUS_WORD: Record<string, string> = { Met: 'met', 'Not met': 'not-met', 'Not verified': 'not-verified' }
export function StatusWord({ children }: { children?: React.ReactNode }): React.JSX.Element {
  const word = Array.isArray(children) ? children.join('') : children
  const kind = typeof word === 'string' ? STATUS_WORD[word] : undefined
  return <strong className={kind ? `criterion-state ${kind}` : undefined}>{children}</strong>
}

export function ReviewCard({ r, b, refresh }: { r: Review; b: BoardState; refresh: () => void }): React.JSX.Element {
  const [note, setNote] = useState('')
  const [noting, setNoting] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const open = r.status === 'open'
  const run = async (fn: () => Promise<unknown>): Promise<void> => setErr(await act(fn, refresh))
  const plainWords = usePlainWords()
  const [sawOpen] = useState(open) // as on a decision card: the stamp lands once when it settles on screen
  const stamp = reviewStamp(r)
  const sensitive = sensitiveFiles(r)
  const sign = signOff(r)
  // Keyed by version: a file Claude updated is drawn afresh, never with the diff it had before.
  const files = (list: Change[]): React.JSX.Element[] => list.map((c) => <ReviewFile key={`${c.id}:${c.version}`} r={r} c={c} b={b} run={run} />)
  const others = r.changes.filter((c) => !sensitive.has(c.id))
  return (
    <div className={'card review-card' + (open ? ' open' : '') + (stamp ? ` settled ${stamp.kind}` : '') + (r.sensitive.length ? ' sensitive' : '')} data-tour={`review:${r.id}`} tabIndex={open ? -1 : undefined} data-needs-you={open || undefined}>
      <div className="meta card-meta">
        {open && <Flag>Review</Flag>}
        {plainWords ? <>{plainWords.review} <span className="plain-id">{r.id}</span></> : r.id} · <SessionLink b={b} id={r.session} /> · {r.changes.length} file{r.changes.length === 1 ? '' : 's'}{r.version > 1 ? ` · version ${r.version}` : ''} · <span title={time(r.created_at)}>{ago(r.created_at)}</span>
        {!open && <span className={'pill ' + r.status}>{r.status.replace('_', ' ')}</span>}
      </div>
      <div className="q">{r.title}</div>
      {r.sensitive.length > 0 && (
        <div className="sensitive-box">
          <b>Sensitive</b> · waits for you, never accepted by Claude
          <ul>{r.sensitive.map((h) => <li key={h.area}><b>{h.area === 'claude' ? 'Claude says' : h.area}</b>: {h.why.join(', ')}</li>)}</ul>
        </div>
      )}
      {r.summary && <div className="card-summary"><Points text={r.summary} session={r.session} /></div>}
      {r.impact && r.impact.files.length > 0 && (
        <details className="impact">
          <summary>Also affects {r.impact.files.length + r.impact.more} file{r.impact.files.length + r.impact.more === 1 ? '' : 's'} outside the diff</summary>
          <ul>{r.impact.files.map((d) => <li key={d.file}><CodeRef text={d.file} session={r.session} /> <span className="meta">uses {d.via.join(', ')}</span></li>)}</ul>
          {r.impact.more > 0 && <div className="meta">and {r.impact.more} more</div>}
          <div className="meta">From the code graph. {r.impact.note}</div>
        </details>
      )}
      {r.impact?.related && r.impact.related.files.length > 0 && (
        <details className="impact">
          <summary>Related paths not changed (intended?): {r.impact.related.files.length + r.impact.related.more} file{r.impact.related.files.length + r.impact.related.more === 1 ? '' : 's'}</summary>
          <ul>{r.impact.related.files.map((d) => <li key={d.file}><CodeRef text={d.file} session={r.session} /> <span className="meta">also calls {d.via.join(', ')}</span></li>)}</ul>
          {r.impact.related.more > 0 && <div className="meta">and {r.impact.related.more} more</div>}
          <div className="meta">From the code graph: these call what the diff calls, and the diff leaves them as they are. {r.impact.note}</div>
        </details>
      )}
      {sensitive.size > 0 && <div className="file-group">Sensitive ({sensitive.size})</div>}
      {files(r.changes.filter((c) => sensitive.has(c.id)))}
      {sensitive.size > 0 && others.length > 0 && <div className="file-group">Other files ({others.length})</div>}
      {files(others)}
      {open && r.removed.length > 0 && <div className="meta">No longer in this change: {r.removed.join(', ')}</div>}
      {r.note && <div className="msg">{r.status === 'replaced' || r.status === 'dismissed' ? r.note : `Your note: ${r.note}`}</div>}
      {open && noting && <textarea autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note to the session about the whole review (optional)" />}
      {(open || stamp) && (
        <div className="sign">
          <SignLine stamp={stamp} land={sawOpen && !open} hint={sign.hint} />
          {open && <div className="bar sign-acts">
            <button className="primary" disabled={sign.waiting > 0} title={sign.hint ?? 'Accept the whole change; Claude is told and applies it'} onClick={() => run(() => window.api.board.submit(r.id, r.version, note))}><Icon name="pen" />{sign.label}</button>
            <span className="grow" />
            {!noting && <button className="sm ghost" onClick={() => setNoting(true)}>+ Note for the session</button>}
            <ConfirmAct label="Dismiss" title="Turn the whole change down; the session is told not to apply it" ask="Turn the whole change down?" yes="Dismiss" no="Keep" className="sm" run={() => run(() => window.api.board.dismissReview(r.id))} />
          </div>}
        </div>
      )}
      {err && <div className="err">{err}</div>}
    </div>
  )
}

// Summary points labelled by Claude (SIGNOFF-44-REVIEW/D4): verified ones show their evidence, inferred ones are dimmed.
// Lines without a label (headings, prose) render as before.
const BULLET = /^\s*[-*]\s+(.*)$/
const point = (line: string): ReturnType<typeof tagged> | null => {
  const m = BULLET.exec(line)
  const t = m ? tagged(m[1]) : null
  return t?.tag ? t : null
}
function Points({ text, session }: { text: string; session: string | null }): React.JSX.Element {
  const lines = text.split('\n')
  if (!lines.some((l) => point(l))) return <Rich text={text} session={session} />
  const out: React.JSX.Element[] = []
  let prose: string[] = []
  const flush = (): void => {
    if (prose.join('').trim()) out.push(<Rich key={out.length} text={prose.join('\n')} session={session} />)
    prose = []
  }
  for (const l of lines) {
    const t = point(l)
    if (!t) { prose.push(l); continue }
    flush()
    out.push(<div key={out.length} className={'point ' + t.tag}><PointTag t={t} /><span>{t.text}{t.source && <span className="meta"> · {t.source}</span>}</span></div>)
  }
  flush()
  return <>{out}</>
}

// One file of a review, framed: its name, lines added and removed and its status; opened, the diff, the conversation
// about it, and its two buttons. Files are not accepted one by one: the card signs off the whole change.
function ReviewFile({ r, c, b, run }: { r: Review; c: Change; b: BoardState; run: (fn: () => Promise<unknown>) => Promise<void> }): React.JSX.Element {
  const [opened, setOpened] = useState(false)
  const [asking, setAsking] = useState<'reject' | 'question' | null>(null)
  const [text, setText] = useState('')
  const [fetched, setFetched] = useState<string | null>(null)
  const diff = c.diff ?? fetched
  useEffect(() => {
    if (opened && diff === null) void window.api.board.reviewDiff(r.id, c.id).then(setFetched)
  }, [opened, diff, r.id, c.id])
  const added = diff ? diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).length : null
  const removed = diff ? diff.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).length : null
  const [status, tone] = fileStatus(c, r.version, r.status === 'open')
  const send = (v: 'reject' | 'question' | 'pending', comment?: string): void => {
    void run(() => window.api.board.verdict(r.id, c.id, v, comment)).then(() => { setAsking(null); setText('') })
  }
  return (
    <div className="file-box" data-file={c.id}>
      <button className="file-head" onClick={() => setOpened(!opened)} aria-expanded={opened} title={opened ? 'Fold' : 'Show the diff, the conversation and the buttons'}>
        <Chev open={opened} /><span className="fn">{c.file}</span>
        {added !== null ? <><span className="plus">+{added}</span><span className="minus">−{removed}</span></> : <span className="meta">{c.lines} lines</span>}
        {c.thread.length > 0 && <span className="meta">· {c.thread.length} repl{c.thread.length === 1 ? 'y' : 'ies'}</span>}
        <span className="grow" />{status && <span className={'fstat ' + tone}>{status}</span>}
      </button>
      {opened && (
        <>
          {diff !== null ? <CodeDiff diff={diff} language={languageForPath(c.file)} /> : <div className="meta pad-s">Loading…</div>}
          {c.thread.length > 0 && <div className="file-thread"><Thread b={b} entries={c.thread} session={r.session} /></div>}
          {asking && (
            <div className="file-ask">
              <div className="meta">{asking === 'reject' ? 'What should it be instead? Words, code, or both.' : 'Your question about this file'}</div>
              <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} />
              <div className="bar">
                <button className="sm primary" disabled={!text.trim()} onClick={() => send(asking, text)}>Send to Claude</button>
                <button className="sm" onClick={() => setAsking(null)}>Cancel</button>
                <span className="meta">{asking === 'reject' ? 'Claude reworks it, and this card updates.' : 'Claude answers here.'}</span>
              </div>
            </div>
          )}
          {r.status === 'open' && (
            <div className="file-acts">
              <button className="sm warn" onClick={() => setAsking('reject')}>✎ Ask for changes</button>
              <button className="sm" onClick={() => setAsking('question')}>💬 Question</button>
              {c.verdict === 'reject' && <button className="sm ghost" title="Sign off without this change; Claude is told" onClick={() => send('pending')}>Take the request back</button>}
            </div>
          )}
        </>
      )}
    </div>
  )
}

type Piece = { title: string; task: string; role: string }

// Whether your latest answer or question on this decision reached its session, with a way to push it again.
function Delivery({ d, b, run }: { d: Decision; b: BoardState; run: (fn: () => Promise<unknown>) => Promise<void> }): React.JSX.Element | null {
  const m = [...b.messages].reverse().find((x) => x.decision_id === d.id)
  if (!m) return null
  const what = m.text.startsWith('The user asks') ? 'Your question' : 'Your answer'
  const how: Record<string, string> = { terminal: 'typed into its terminal', stop: 'at the end of its turn', wait: 'while it waited for your answer', inbox: 'from its inbox' }
  if (m.submitted_at) return <div className="delivery ok">✓ {what} reached the session · {time(m.submitted_at)}{m.via ? ` · ${how[m.via] ?? m.via}` : ''}</div>
  if (m.failed) return (
    <div className="delivery bad">⚠ {what} was {m.failed}.
      <button onClick={() => run(() => window.api.board.resend(m.id))}>Resend</button></div>
  )
  if (m.delivered_at) return <div className="delivery">… Typing {what.toLowerCase()} into the session</div>
  return (
    <div className="delivery wait">{what} has not reached the session yet. It is sent once the session is idle and ready.
      <button onClick={() => run(() => window.api.board.deliver(m.session))} title="Starts the session if it is not running">Send now</button></div>
  )
}

// Which pieces of a split to start: kept by the card, so the button that starts them sits on its sign line.
// Starting answers the decision with who is doing what; the cap is checked in main.
type SplitPick = { keep: number[]; starting: boolean; toggle: (i: number) => void; start: (decision: string, run: (fn: () => Promise<unknown>) => Promise<void>) => Promise<void> }
function useSplitPick(pieces: Piece[] | null): SplitPick {
  const [keep, setKeep] = useState(() => (pieces ?? []).map((_, i) => i))
  const [starting, setStarting] = useState(false)
  return {
    keep, starting,
    toggle: (i) => setKeep(keep.includes(i) ? keep.filter((k) => k !== i) : [...keep, i].sort()),
    // Disabled while starting, so a second click cannot start the team twice (main refuses it too).
    start: (decision, run) => { setStarting(true); return run(() => window.api.chat.startSplit(decision, keep)).finally(() => setStarting(false)) }
  }
}

function SplitPieces({ pieces, pick }: { pieces: Piece[]; pick: SplitPick }): React.JSX.Element {
  return (
    <div className="split-pick">
      {pieces.map((p, i) => (
        <label key={i} className="inline split-piece">
          <input type="checkbox" checked={pick.keep.includes(i)} onChange={() => pick.toggle(i)} />
          <span className="pill">{p.role}</span><b>{p.title}</b><span className="meta">{p.task}</span>
        </label>
      ))}
    </div>
  )
}
