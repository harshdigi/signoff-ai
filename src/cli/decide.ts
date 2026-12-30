// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename, dirname, isAbsolute, join, realpathSync, resolve, slashed, workingFolder } from '../shared/path'
import { execFileSync, spawnSync } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { parseArgs } from 'util'
import { openStore, type Store } from '../main/store'
import { addonsDir, dataDir, dbPath } from './db-path'
import { main as activityHook } from './hook-activity'
import { recordActivity } from '../shared/activity'
import * as b from '../shared/board'
import { folderFields, isFallbackFolder } from '../shared/session-folder'
import { runMcp } from './mcp'
import * as tk from '../shared/tickets'
import { search } from '../shared/memory'
import { syncBoard } from '../main/store/import-board'
import { getSettings } from '../main/settings'
import { addedLines, labelledPoints, match, rulesFor, unlabelled, type Hit } from '../shared/sensitive'
import { processList, programOf } from '../shared/process-list'
import { isInside, namePathPlainly, relativePath } from '../shared/system-paths'
import { GRAPH_FILE, graphBrief, graphifyBin, hasGraph, impactOf, refresh, safeEnv } from '../shared/graph'
import { acceptByClaude, autonomyBrief, delegate, DISCUSS_BRIEF, getAutonomy, getDiscuss, CHAT_SETTLED_NEEDS_CARD, latestPlan, PLAN_ITEM, whyNotSelfAnswer, type Signed, kindsOf, LOCKED, NO_KIND, PHASES } from '../shared/autonomy'
import { allowedHere } from '../shared/standing'
import { startMonitor } from '../shared/monitors'
import { repoOfFolder } from '../main/monitor-setup'
import { anchorsFor, docsBrief, findDocs, indexDocs, touchedDocs, verifyDocs } from '../main/flows'
import { protocolParts } from '../main/protocol'
import { checkHandOver, finishPiece, gateApplies, passPiece, piecesOf, proposeSplit, proposeTeam, setupLines, teamBrief, leadWith } from '../shared/team'
import { addRun, customRuns, gateCommands, GROUPS, removeRun } from '../main/runs'
import { gateCandidates, sourceProblem } from '../main/gate-candidates'
import { postGateSetup } from '../shared/gate-setup'
import { GATE_GROUP, gateLine, redGateText, type GateFact, type GateRun } from '../shared/gate'
import { addFinding, answerFinding, closeFinding, findingLines, findingPlace, MAX_ROUNDS, reopenFinding, sendFindings, withdrawFinding } from '../shared/review-findings'
import { repoRootOf } from '../main/gate-runner'
import { runGit } from '../main/git-run'
import { cardsToCheck, eventLines, reviewerLensLines, verifierBriefFor, jobBrief, jobEvents, jobLines, jobOf, jobView, postUnverified, startJob, whyNoJob } from '../shared/jobs'
import { addCase, cases, planOf, setCase, type CaseStatus } from '../shared/testplan'
import { approvedRequirements, postRequirement, requirementVersions, standingLines, standingOf, tieCase, whyNotSigned, type SignedRequirement } from '../shared/requirement'
import { postResult } from '../shared/delivery'
import { costTable } from '../shared/session-cost'
import { sessionCostOf, ticketCostOf } from '../main/cost-facts'
import { ownStatusLine } from '../main/statusline'
import { TranscriptCopies } from '../main/transcript-copies'
import { openComments, replyComment } from '../shared/comments'
import { visualAnchor } from '../shared/visual-comments'
import type { TaskGroup } from '../main/tasks'
import { runAsk } from './ask'
import { checkAddon, listAddons } from '../main/addon-check'
import { nowBuiltIn, SHIPPED_ADDONS } from '../main/first-party-addons'
import { settingsTableState } from '../main/addon-state'
import { corePaths, coreStatusLines, pendingCoreBuild, requestCoreBuild, settingsTableCore } from '../main/core-state'
import { hasCopy, MINE } from '../main/core-copy'
import { developerOn } from '../main/developer-mode'
import { nodeRunner } from '../main/node-runner'
import { askToSettle, lastPromptAtFile, settle, staleDecisions } from '../shared/stale'
import { PERMISSION_WAIT_MS } from '../shared/approvals'
import { claimsAnswer, onlyTheUserAnswers, recordedByClaude, type ProofKind, type Who } from '../shared/proof'
import type { AddonsReply, AnswerReply, DeliveryReply, GateReply, GateSealsReply, PermissionReply, WhoReply } from '../shared/cli-wire'
import { askApp } from './app-client'
import { addLink, addTrace, findEntity, foundAt, getGodMode, GOD_MODE_BRIEF, KINDS, mapLines, NEAR, readMap, repoKey, setProperty, upsertEntity, type Kind } from '../shared/project-map'

// signoff (old name: decide, still works): how Claude sessions talk to Signoff AI.

const USAGE = `signoff <command> [options]   (session id defaults to $CLAUDE_CODE_SESSION_ID; decide is the same command)
  register  [--ticket K] [--title T] [--description D]   [--parent SESSION-ID: nest under that session; its first 8+ characters are enough]
            [--cwd DIR: move this session to that folder, e.g. a repo or worktree, so a team can start from it]
            [--base REF: Files changed diffs against this ref; --base auto goes back to the automatic pick]
  autonomy                       what this session may settle itself, and what waits for the user
  plan      --ticket K --id Dn --file PLAN [--question Q]   Plan first: the whole plan as one approval card
  require   --ticket K --id Dn --goal G --criterion C [--criterion ...] [--out-of-scope X]...   the requirement card: what done
            means, as short checkable criteria. Only the user approves it. A change later is a new card (a new --id)
  requirement [--ticket K]       the signed requirement and where each criterion stands (met, not met, not verified)
  deliver   --ticket K --id Dn --built-file FILE   the result card: the app works out the report against the signed
            requirement. FILE: what you built, as points "- [verified file:line] ..." or "- [inferred] ...". Only the user accepts it
  cost      [--ticket K]         time, turns, tokens and cost (USD) of this session, or of a ticket with a line per session.
            Only what was recorded; a missing number reads "not recorded"
  monitor   [--window MIN] [--every MIN]   start the monitor on this branch's PR (only when after.monitor is handed over)
  status    [--state starting|working|waiting|done] [--note N] [--description D]
  post      --ticket K --id Dn --question Q [--context C]... [--option "Label :: what happens"]... [--recommend "Label :: why"]
            [--evidence "file:line :: what it shows"]... [--if-wrong W] [--ref K/Dn]... [--draft T | --draft-file FILE]
            [--level ask|inform|auto] [--action consent --item KIND[,KIND] | --action terminal --command C] [--force]
  wait      --ticket K --id Dn [--id ...] | --review R-n   [--timeout 3000] [--interval 2]
  inbox     print undelivered board messages and mark them delivered
  list      [--ticket K] [--open]
  answer    --ticket K --id Dn --text T   from your own terminal: Signoff AI asks you to confirm it in the app, then signs it.
            Refused inside a Claude session (the user answers on the card)
  ack       --ticket K --id Dn [--id ...]
  reply     --ticket K --id Dn --text T | --text-file FILE   (a file keeps line breaks: points, paragraphs)
  settle    --ticket K --id Dn --text T [--done]   the chat decided it (an option, or something else); --done: already implemented
            inside a session: for a decision whose --item is handed to you (signoff autonomy). Never a plan, an
            approval, a terminal action or an always-ask item. Otherwise it prints what to do instead
  withdraw  --ticket K --id Dn --reason R | --review R-n --reason R   (a review you posted that no longer applies)
  propose   --ticket K --title T --patch FILE [--summary S | --summary-file FILE] [--file NAME] [--review R-n]
            [--sensitive "FILE: RISK" ...]   summary points: "- [verified file:line] ..." or "- [inferred] ..."
  review    --id R-n
  review-reply --id R-n --change Cn --text T | --text-file FILE
  recall    <words> [--ticket K] [--limit N]   earlier decisions, reviews and chats about a topic
  visuals                        the visual blocks the app draws in chat, plans and docs: every shape, its limits, an example
  graph     query|explain|path|affected ...    asks this repo's code graph (Graphify), updated first
  split     --ticket K --id Dn --piece "Title :: what to do" [--piece ...] [--role R]   a team lead proposes child sessions
  done      --summary S   a team member finished its piece. A piece that edits code must be committed; the app runs the
            repo's gate commands on that commit first. Green or no gate set: the lead and the reviewers are told. Red: nobody
            is told, and you get the failing output
  finding   add --of SESSION --at FILE[:LINE] --text T [--elsewhere WHY] | send --of SESSION | close --id N | reopen --id N --text T
            | withdraw --id N --text T   the reviewer: findings on an implementer's piece, sent to it as one message
            | answer --id N --fixed "what changed" | --disagree "why"   the implementer answers one
            | list [--of SESSION]   two rounds at most; what is not agreed after that goes to the user as one card
  team      list | use --workflow ID | propose --ticket K --id Dn --name N [--description D] --role "role :: count|N :: what it does"... [--reads-only ROLE]...
            [--good-for G]... [--not-for N]...   team setups: list them, lead one from this session, or propose a new one
            (the user approves it on the board; it is saved in Workflows and this session leads it)
  comment   reply --id N --text T | --text-file FILE | list   answer a review comment (#cN) so the reply shows by the code; list: unanswered ones
  test      add --title T [--steps S] [--expected E] [--criterion N] | set --idx N [--status pending|pass|fail|blocked] [--evidence E]
            [--criterion N] | list   the test plan of this session's ticket (or this session): draft cases, then verify them
            with evidence. --criterion N: the criterion of the signed requirement the case proves
  run       add --label L --command C [--group launch|console|test|seed|other|gate] [--folder F] | list [--folder F] | remove --label L [--folder F]
            run commands the app's Run panel shows for a repo (F: the repo, default the current folder)
            group gate: the repo's own checks, run by the app before a team hand-over. Set from your own terminal only:
            inside a Claude session it is refused (signoff gate propose)
  gate      suggest [--folder F] | propose --ticket K --id Dn --command "label :: command" [--command ...] --found "label :: path:line" [--found ...]
            [--skipped "command :: why it is left out"]... [--context C]... [--folder F]
            a repo's gate: its own checks (tests, lint, types, build). suggest: the checks its files name, each with the
            place that names it; nothing is run. propose: one card with the commands and where each was found. Only the
            user approves it, and only then does the app save them. A command no file names, or one that always passes, is refused
  pass      --of SESSION [--summary S]   the reviewer passed an implementer's piece (tells the lead to merge it). Refused
            while a finding is open, fixed but not closed, or disputed, or the gate is not green on the piece's commit
  job       [--ticket K] | events [--ticket K] | unverified --ticket K --id Dn --criterion N [--criterion M] --reason R
            a factory job (a team setup with stages): each stage as done, current or to come, what it waits for, and what
            you run next. Nobody sets the stage: the app works it out. events: its log. unverified: asks the user to accept
            criteria nobody can verify here
  subtask   add --ticket K --title T [--decision Dn]... [--jira KEY] | set --ticket K --idx N [--status S] [--jira KEY] | list --ticket K
  docs      for <file> | find <words> | touched | verify   flow docs (Settings): docs anchored on a file, docs by name or heading,
            docs anchored on this repo's changed files, anchors that no longer hold
  map       add --name X --kind endpoint|service|table|job|client|screen|other --file F --line N [--module M] [--about A] [--suggested --reason R]
            | link --from <name|id> --to <name|id> --label L | prop --entity <name|id> --key K --label L --value V [--options a,b,c] --bind file:line
            | trace --title T --step "entity :: label"... | show     the project map of this repo (God mode beta)
            [--repo PATH: when the session's folder is not the repo; default: the session's folder, else this folder]
  addon     check <id> | list   your add-ons (the Customize Signoff session): check one before its final save (exit 1 on problems), or list them
  core      status | build [--no-wait] | log [--lines N]   your private copy of the app (Customize Signoff): where it stands; ask the
            running app to build it (waits and prints the result; exit 1 on failure); the last build's log
  hook      session-start [--terminal] | permission | stop [--terminal] | activity <Event>   (Claude Code hook input on stdin; --terminal: a session in your own terminal)
            | statusline   the status line of a session the app started (Claude Code's status line JSON on stdin): records its cost estimate and plan limits
  ask       <question> [--skill S] [--folder F] [--model M]   a short spoken-style answer (for Siri / Shortcuts)
  import-prototype <board.json>   copy the prototype board's sessions, decisions and reviews in (switch-over)
  mcp       permission-prompt MCP server for chat sessions (needs $DECISION_IDE_SESSION; run with your own Node)`


const run = (cmd: string, args: string[]): string => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

// signoff graph query|explain|path|affected ... (SIGNOFF-46-GRAPH): asks the repo's code graph, updated first (D4).
// The arguments go to graphify as given, with --graph pointing at this repo's graph. Only these four read-only commands.
const GRAPH_CMDS = ['query', 'explain', 'path', 'affected']
function graphCmd(args: string[]): number {
  const [sub, ...more] = args
  if (!GRAPH_CMDS.includes(sub ?? '')) throw new Usage(`signoff graph ${GRAPH_CMDS.join('|')} ...   asks the code graph of this repo`)
  const bin = graphifyBin()
  if (!bin) throw new b.BoardError('graphify is not installed (the user installs it in Settings → Code graph)')
  const top = run('git', ['rev-parse', '--show-toplevel'])
  if (!top || !hasGraph(top)) throw new b.BoardError('no code graph for this repo yet (the user builds it in Settings → Code graph)')
  refresh(top, bin, 'update')
  const r = spawnSync(bin, [sub, ...more, '--graph', join(top, GRAPH_FILE)], { cwd: top, env: safeEnv(process.env), encoding: 'utf8', timeout: 60_000 })
  process.stdout.write(r.stdout ?? '')
  process.stderr.write(r.stderr ?? '')
  return r.status ?? 1
}

// signoff core status | build [--no-wait] | log [--lines N] (SIGNOFF-59 step 6).
// build leaves a request in the store; the running app takes it (its store watch, no window needed) and builds.
// It waits here, reading the store every CORE_POLL_MS, until a build that ended after the request is recorded.
const CORE_USAGE = 'signoff core status | build [--no-wait] | log [--lines N]'
const CORE_POLL_MS = 10_000
const CORE_WAIT_MS = 60 * 60_000
// signoff addon and signoff core work only while the user has developer tools on (main/developer-mode.ts).
// The app enforces it; this says so up front instead of leaving a request the app will ignore.
function needDeveloperTools(): void {
  if (!developerOn(dataDir())) throw new b.BoardError('developer tools are off in Signoff AI, so add-ons and builds of your copy do nothing. Only the user can turn them on: Settings → General → Developer tools.')
}

function coreCmd(args: string[]): number {
  needDeveloperTools()
  const [sub, ...more] = args
  const { values: o } = parseArgs({ args: more, strict: true, options: { 'no-wait': { type: 'boolean' }, lines: { type: 'string' } } })
  const db = openStore(dbPath())
  const paths = corePaths(dataDir())
  if (sub === 'status') {
    const s = settingsTableCore(db).read()
    const exists = hasCopy(paths.dir)
    const ahead = exists && s.base ? Number(run('git', ['-C', paths.dir, 'rev-list', '--count', `${s.base}..${MINE}`]) || NaN) : null
    console.log(coreStatusLines(s, { dir: paths.dir, source: getSettings(db).coreSource, exists, ahead: Number.isNaN(ahead) ? null : ahead, requested: pendingCoreBuild(db) }).join('\n'))
    return 0
  }
  if (sub === 'log') {
    if (!existsSync(paths.log)) throw new b.BoardError('no build log yet (signoff core build)')
    const n = Number(o.lines ?? 200)
    if (!Number.isInteger(n) || n < 1) throw new Usage(CORE_USAGE)
    console.log(readFileSync(paths.log, 'utf8').trimEnd().split('\n').slice(-n).join('\n'))
    return 0
  }
  if (sub !== 'build') throw new Usage(CORE_USAGE)
  const at = Date.now()
  requestCoreBuild(db, at)
  console.log('build requested; the app builds it (it must be running)')
  if (o['no-wait']) return 0
  const store = settingsTableCore(db)
  let stage: string | null = null
  for (const end = at + CORE_WAIT_MS; Date.now() < end;) {
    sleep(CORE_POLL_MS)
    const s = store.read()
    if (s.lastBuild && s.lastBuild.at >= at) {
      if (s.lastBuild.ok) {
        console.log(`built ${s.lastBuild.sha}; staged for "Restart to use your build" in Add-ons`)
        return 0
      }
      console.log(`build ${s.lastBuild.cancelled ? 'stopped' : 'failed'} at ${s.lastBuild.stage}:\n${s.lastBuild.tail.join('\n')}`)
      return 1
    }
    if (s.building && s.building.stage !== stage) console.log(`… ${(stage = s.building.stage)}`)
    if (!s.building && pendingCoreBuild(db)) console.log('… waiting for the app to take the request (is Signoff AI running?)')
  }
  console.log('no result after 60 minutes: signoff core status')
  return 1
}

// signoff addon check <id> | list (SIGNOFF-59 step 3). check prints each problem on its own line and exits 1.
// The syntax check needs a Node: yours, found on PATH (main/node-runner.ts). The app's binary no longer runs as Node.
// The long form of the protocol's Visuals section (resources/visuals-reference.md), printed on request so it costs
// no context until a session wants it. The resources folder: as for addon check below.
function visualsCmd(): number {
  console.log(readFileSync(join(process.env.DECISION_IDE_RESOURCES || join(__dirname, '../../resources'), 'visuals-reference.md'), 'utf8').trimEnd())
  return 0
}

// list: which approvals count is the app's to say (it signs them, main/addon-approvals.ts), so the lines come from
// the running app. Not running: nothing can be checked, and every code add-on reads as not allowed yet.
async function addonCmd(args: string[]): Promise<number> {
  needDeveloperTools()
  const [sub, id, ...more] = args
  if (more.length) throw new Usage('signoff addon check <id> | list')
  if (sub === 'list' && !id) {
    const fromApp = await askApp<AddonsReply>({ op: 'addons' })
    console.log((fromApp?.lines ?? listAddons(addonsDir(), settingsTableState(openStore(dbPath())).read(), {}, process.env.PATH ?? '', (id) => nowBuiltIn(id, join(addonsDir(), id), SHIPPED_ADDONS))).join('\n'))
    return 0
  }
  if (sub !== 'check' || !id) throw new Usage('signoff addon check <id> | list')
  // The resources folder: set by the app for the commands it runs; else the one beside this bundle (out/cli).
  const problems = checkAddon(addonsDir(), id, nodeRunner(process.env.DECISION_IDE_RESOURCES || join(__dirname, '../../resources'), process.env))
  if (!problems.length) {
    console.log(`${id}: ok`)
    return 0
  }
  console.log(problems.join('\n'))
  return 1
}

// The Claude process this command runs under: CLAUDE_PID, else walk up to the nearest "claude".
function claudePid(): string | null {
  if (process.env.CLAUDE_PID) return process.env.CLAUDE_PID
  // Run by the app for a client (main/cli-server.ts): the walk starts at the client, not at the app.
  let cur = process.env.SIGNOFF_CLIENT_PID || String(process.ppid)
  if (process.platform === 'win32') {
    const listing = processList()
    const all = new Map(run(listing.command, listing.args).split(/\r?\n/).map((l) => /^\s*(\d+)\s+(\d+)(?:\s+\S+){3}\s+(.*)$/.exec(l)).flatMap((m) => (m ? [[m[1], { parent: m[2], command: m[3] }]] : [])))
    for (let i = 0; i < 8; i++) {
      const at = all.get(cur)
      if (!at) return null
      if (programOf(at.command) === 'claude') return cur
      cur = at.parent
    }
    return null
  }
  for (let i = 0; i < 6; i++) {
    const row = run('ps', ['-o', 'ppid=,comm=', '-p', cur]).trim().split(/\s+(.*)/)
    if (row.length < 2 || !row[0]) return null
    if (basename(row[1] || '').startsWith('claude')) return cur
    cur = row[0]
  }
  return null
}

const ttyOf = (pid: string | null): string | null => {
  if (process.platform === 'win32') return null // no terminal devices there
  const t = pid ? run('ps', ['-o', 'tty=', '-p', pid]) : ''
  return t && t !== '??' && t !== '?' ? '/dev/' + t : null
}

class Usage extends Error {}
const DISCUSS_POSTS_NOTHING = 'this session is in Discuss mode: nothing is posted. Talk it through in the chat; the user switches to Decide when it is time to act.'

// Inside a Claude session (SIGNOFF-60). Two marks, either is enough:
// - DECISION_IDE_APP: set by the app for every session it starts (main/protocol.ts protocolLaunch);
// - CLAUDECODE: set by Claude Code itself for every command it runs, so sessions in your own terminal count too.
const insideClaudeSession = (): boolean => !!process.env.DECISION_IDE_APP || !!process.env.CLAUDECODE

// A session does not answer its own decisions (shared/autonomy.ts whyNotSelfAnswer). Inside one:
// - signoff answer and signoff settle work for a decision its autonomy hands to Claude, in Auto mode;
// - a plan, an approval, a terminal action and an always-ask item are never the session's;
// - an ordinary question the user settled in the chat: noted with signoff reply and confirmed on the card, or
//   closed by signoff settle, as CHAT_SETTLED_NEEDS_CARD says.
// The session is the one this command runs in (its environment), whatever --session says.
// Returns the name the answer is recorded under (Claude's, never yours); null outside a session.
// This stops an honest session. A dishonest one is stopped by the signature: only the app signs your answers, and
// an answer recorded as Claude's never counts for something only you can answer (shared/proof.ts).
function selfAnswerBy(db: Store, id: string, how: 'answer' | 'settle', signed: Signed): string | null {
  if (!insideClaudeSession()) return null
  const session = process.env.DECISION_IDE_SESSION || process.env.CLAUDE_CODE_SESSION_ID
  const fallback = getSettings(db).autonomy
  const no = session && db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(session)
    ? whyNotSelfAnswer(db, session, id, { how, chatSettledNeedsCard: CHAT_SETTLED_NEEDS_CARD, fallback, signed })
    : { why: 'this session is not on the board', ordinary: false }
  if (!no) {
    const item = (db.prepare('SELECT autonomy_item FROM decisions WHERE id = ?').get(id) as { autonomy_item: string | null }).autonomy_item
    const handed = item ? delegate(db, session!, item, fallback, signed) : null
    return handed && 'by' in handed ? handed.by : 'chat'
  }
  const [ticket, number] = id.split('/')
  const at = `--ticket ${ticket} --id ${number}`
  // What the session does next, as exact commands.
  const next = !no.ordinary ? 'Wait for the user to answer it on its card.'
    : CHAT_SETTLED_NEEDS_CARD ? `If the user settled it in the chat, note that on its card: signoff reply ${at} --text "Settled in the chat: <what was decided>". Then tell the user to confirm it on the card, and keep working from what they said.`
    : `If the user settled it in the chat: signoff settle ${at} --text "<what was decided>".`
  throw new b.BoardError(`a session cannot answer its own decision ${id}: ${no.why}. ${next}`)
}

// Whose answer a card carries (shared/proof.ts). The app checks its own signature; with the app not running nothing
// can be checked, so only what Claude may record itself counts and your answers read as not answered yet.
async function whoAnswered(db: Store, kind: ProofKind, ref: string): Promise<Who | null> {
  if (!claimsAnswer(db, kind, ref)) return null
  const r = await askApp<WhoReply>({ op: 'who', kind, ref })
  return r ? r.who : recordedByClaude(db, kind, ref) ? 'claude' : null
}

// Which plan approvals are yours, asked from the app before autonomy is read (delegate itself cannot wait).
async function yourPlans(db: Store, sessions: (string | undefined)[]): Promise<Signed> {
  const yours = new Set<string>()
  for (const s of new Set(sessions)) {
    const plan = s ? latestPlan(db, s) : undefined
    if (plan && (await whoAnswered(db, 'decision', plan.id)) === 'user') yours.add(plan.id)
  }
  return (id) => yours.has(id)
}

// The gate of a team member's piece (shared/gate.ts), from the running app: it runs the commands and holds the key
// that vouches for a run. run: run them now (signoff done); else where the gate stands (signoff pass).
// null: the session's role reads only, or it is no team member: no gate, and nothing is asked.
async function gateFromApp(db: Store, session: string, run: boolean): Promise<{ fact: GateFact; runs: GateRun[]; reused: boolean } | null> {
  if (!gateApplies(db, session)) return null
  const r = await askApp<GateReply>({ op: 'gate', session, run })
  if (!r) throw new b.BoardError('Signoff AI is not running, and only the app runs the gate. Open it, then run this again.')
  if ('refused' in r) throw new b.BoardError(r.refused)
  return r
}

// The signed requirement of a plan (shared/requirement.ts): the newest version whose card carries the user's own
// approval. Only the app can tell (it checks its signature), so with the app closed there is none to go by.
const APP_CLOSED = 'Signoff AI is not running, and only the app can check the approval on a requirement. Open it, then run this again.'
async function signedRequirementNow(db: Store, plan: string): Promise<SignedRequirement> {
  const yours = new Set<string>()
  for (const v of requirementVersions(db, plan)) {
    if (!claimsAnswer(db, 'decision', v.decision)) continue
    const r = await askApp<WhoReply>({ op: 'who', kind: 'decision', ref: v.decision })
    if (!r) throw new b.BoardError(APP_CLOSED)
    if (r.who === 'user') yours.add(v.decision)
  }
  const signed = approvedRequirements(db, plan, (id) => yours.has(id)).at(-1)
  if (!signed) throw new b.BoardError(whyNotSigned(db, plan))
  return signed
}

// Where a session's saved conversation is, for its time and tokens: Claude Code's file, else the copy the app keeps
// (in the same folder the app uses). Saving is off here: it only locates and unpacks a copy.
const costTranscripts = (): TranscriptCopies => new TranscriptCopies(join(dataDir(), 'transcripts'), () => false)

// Hook input: Claude Code's JSON on stdin. Run by the app for a client, it comes in a file (main/cli-server.ts).
const hookInput = (): string => readFileSync(process.env.SIGNOFF_STDIN_FILE || 0, 'utf8')

// How long a terminal permission prompt waits for an answer in the app before Claude Code shows its own (hook timeout is 600 s).
const PERMISSION_WAIT = Number(process.env.DECISION_IDE_PERMISSION_WAIT_MS || PERMISSION_WAIT_MS)

// Registers session s for the current folder. Shared by `register` and the SessionStart hook.
// The session's folder comes from Claude Code (the SessionStart hook passes it as `where`). A later `signoff register`
// keeps the recorded folder: it may run from wherever a command cd'd to, and moving the session would hide it from the
// Sessions list of its folder.
function register(db: Store, s: string, o: { ticket?: string; title?: string; description?: string }, where?: string): Record<string, unknown> {
  const prev = db.prepare('SELECT state, cwd FROM sessions WHERE id = ?').get(s) as { state: string; cwd: string | null } | undefined
  const folder = folderFields(where || prev?.cwd || workingFolder(), o.ticket)
  // The Claude process here belongs to the env session: never attach its pid/tty to another session id.
  const env = process.env.CLAUDE_CODE_SESSION_ID
  const pid = !env || env === s ? claudePid() : null
  b.touchSession(db, s, {
    ...folder, title: o.title, description: o.description,
    tty: ttyOf(pid), pid: pid ? Number(pid) : undefined, archived: false,
    state: !prev || ['starting', 'done'].includes(prev.state) ? 'working' : undefined
  })
  return db.prepare('SELECT * FROM sessions WHERE id = ?').get(s) as Record<string, unknown>
}

const decisionLines = (db: Store, ticket?: string, open?: boolean): string[] => {
  const where = [ticket ? 'ticket = @ticket' : '', open ? "status = 'open'" : ''].filter(Boolean).join(' AND ')
  const rows = db.prepare(`SELECT * FROM decisions ${where ? 'WHERE ' + where : ''} ORDER BY created_at, rowid`)
    .all({ ticket: ticket?.toUpperCase() }) as Record<string, string>[]
  return rows.map((d) => {
    const refs = JSON.parse(d.refs) as string[]
    return `${d.id} [${d.status}${d.level && d.level !== 'ask' ? ' · ' + d.level : ''}] ${d.question}` + (refs.length ? `  (refs ${refs.join(', ')})` : '') + (d.answer ? `\n    -> ${d.answer}` : '')
  })
}

// Claude Code hooks for sessions the app starts (resources/decision-protocol). Input is the hook JSON on stdin.
// - session-start: register, then hand Claude the ticket's decisions as context.
// - stop: deliver queued board messages by blocking the stop once.
// The rules the app would put in the system prompt (protocol.ts), read from its resources folder
// (DECISION_IDE_RESOURCES, set by the decide launcher).
function protocolText(db: Store): string[] {
  const res = process.env.DECISION_IDE_RESOURCES
  if (!res) throw new Usage('--terminal needs DECISION_IDE_RESOURCES (set by the decide launcher)')
  return protocolParts(res, getSettings(db)).map((p) => p.trim())
}

async function hook(db: Store, event: string | undefined, terminal = false): Promise<number> {
  const input = JSON.parse(hookInput() || '{}') as {
    session_id?: string; cwd?: string; stop_hook_active?: boolean; transcript_path?: string; source?: string; agent_id?: string
    tool_name?: string; tool_input?: Record<string, unknown>; tool_use_id?: string
  }
  if (!input.session_id) throw new Usage('hook input has no session_id')
  if (event === 'session-start') {
    if (input.cwd) process.chdir(input.cwd)
    // A folder moved with register --cwd survives restarts while it is inside the folder Claude runs in (SIGNOFF-29/D2).
    const here = workingFolder()
    const recorded = db.prepare('SELECT cwd, start_cwd FROM sessions WHERE id = ?').get(input.session_id) as { cwd: string | null; start_cwd: string | null } | undefined
    const kept = recorded?.cwd
    // Started where it always starts: the folder it works in stays too, wherever that is (SIGNOFF-76).
    const startedAsUsual = !!recorded?.start_cwd && existsSync(recorded.start_cwd) && realpathSync(recorded.start_cwd) === realpathSync(here)
    const inside = !!kept && existsSync(kept) && (startedAsUsual || isInside(here, realpathSync(kept)))
    // $HOME or a folder outside git: Claude Code started away from the session's folder (it was gone). The recorded
    // folder and transcript stay, so the session is not moved to the stand-in.
    const fallback = isFallbackFolder(kept ?? null, here)
    const ticket = register(db, input.session_id, {}, inside || fallback ? kept! : here).ticket as string | null
    // Where Claude Code saves this conversation: the app's chat panel shows the session from it.
    if (input.transcript_path && !fallback) db.prepare('UPDATE sessions SET transcript = ? WHERE id = ?').run(input.transcript_path, input.session_id)
    // This run's ready mark: the app types into a started session only after it (chat.ts claudeReady).
    // - Not on compact: that runs mid-turn, and idle would end the turn in the app.
    if (input.source !== 'compact') recordActivity(db, input.session_id, { status: 'idle', detail: null }, Date.now())
    // The shared tmux session it runs in (set by the app, or by the `claude` wrapper in your shell), so both can use it.
    if (process.env.DECISION_IDE_TMUX) db.prepare('UPDATE sessions SET tmux = ? WHERE id = ?').run(process.env.DECISION_IDE_TMUX, input.session_id)
    const lines = ['# Signoff AI session', `Registered on the board as session ${input.session_id}.`]
    if (ticket) {
      const ds = decisionLines(db, ticket).slice(-40)
      lines.push(`Ticket: ${ticket}. Decisions on the board for it (cite them by id; do not re-ask settled ones):`, ds.join('\n') || '(none yet)')
    } else lines.push('Ticket: none (the branch has no issue key). Set one before posting: signoff register --ticket <KEY>')
    // A factory job adds to the team brief: the stages for its lead, the verifier's task, the reviewer's lenses.
    lines.push(...teamBrief(db, input.session_id), ...jobBrief(db, input.session_id), ...verifierBriefFor(db, input.session_id), ...reviewerLensLines(db, input.session_id))
    lines.push('', autonomyBrief(getAutonomy(db, input.session_id, getSettings(db).autonomy)))
    if (getDiscuss(db, input.session_id, getSettings(db).discuss)) lines.push('', DISCUSS_BRIEF)
    if (getGodMode(db, input.session_id, getSettings(db).betaGodMode)) lines.push('', GOD_MODE_BRIEF)
    // Flow docs (Settings): every session is told to look there first.
    const flow = getSettings(db).flowDocs
    if (flow) lines.push('', ...docsBrief(flow))
    const graphLines = graphBrief(run('git', ['rev-parse', '--show-toplevel']))
    if (graphLines.length) lines.push('', ...graphLines)
    // Sessions outside the app get no --append-system-prompt, so the rules come with the context instead.
    if (terminal) lines.unshift(...protocolText(db), '')
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: lines.join('\n') } }))
    return 0
  }
  // PermissionRequest (terminal chats): the prompt becomes a card in the app. The app files it, waits for your answer
  // and signs it (main/approval-desk.ts); this only passes the answer on. Nothing is printed, so Claude Code shows its
  // own prompt, when you choose the terminal, nobody answers in time, or the app is not running.
  if (event === 'permission') {
    if (!input.tool_name) throw new Usage('permission hook input has no tool_name')
    const r = await askApp<PermissionReply>({ op: 'permission', ask: { session: input.session_id, tool: input.tool_name, input: input.tool_input ?? {}, toolUseId: input.tool_use_id }, waitMs: PERMISSION_WAIT })
    if (r?.decision) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: r.decision } }))
    return 0
  }
  if (event === 'stop') {
    // Claude Code runs Stop hooks again after a block; without this guard the session could never stop.
    if (input.stop_hook_active) return 0
    // Inside a helper agent (Claude Code names it in agent_id): board messages are the session's own, so they wait
    // for it. Handing them to the helper would make it act on what the lead was told.
    if (input.agent_id) return 0
    const msgs = b.popMessages(db, input.session_id, 'stop')
    if (msgs.length) {
      console.log(JSON.stringify({ decision: 'block', reason: 'Messages from the decision board (sent by the user):\n\n' + msgs.map((m) => m.text).join('\n') }))
      return 0
    }
    // Decisions the chat moved past (you kept talking instead of answering the card): ask once to settle or close them.
    const stale = getSettings(db).tidyDecisions ? staleDecisions(db, input.session_id, input.transcript_path ? lastPromptAtFile(input.transcript_path) : null) : []
    if (stale.length) console.log(JSON.stringify({ decision: 'block', reason: askToSettle(db, stale, CHAT_SETTLED_NEEDS_CARD) }))
    return 0
  }
  throw new Usage('hook is session-start, permission or stop')
}

async function main(argv: string[]): Promise<number> {
  // Like the prototype, --session may come before the command: decide --session X post ...
  const args = [...argv]
  let globalSession: string | undefined
  while (args[0] === '--session') {
    globalSession = args[1]
    args.splice(0, 2)
  }
  const [cmd, ...rest] = args
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(USAGE)
    return cmd ? 0 : 2
  }
  if (cmd === 'import-prototype') {
    if (!rest[0]) throw new Usage('import-prototype needs the path to board.json')
    const counts = syncBoard(openStore(dbPath()), rest[0])
    console.log(Object.entries(counts).map(([k, n]) => `${k}: ${n}`).join(', ') || 'nothing to copy')
    return 0
  }
  if (cmd === 'mcp') {
    const s = process.env.DECISION_IDE_SESSION
    if (!s) throw new Usage('mcp needs DECISION_IDE_SESSION')
    // Runs until Claude Code closes stdin.
    try {
      await runMcp(s)
    } catch (e) {
      console.error(`signoff mcp: ${(e as Error).message}`)
      return 1
    }
    await new Promise((r) => process.stdin.once('close', r))
    return 0
  }
  if (cmd === 'visuals') return visualsCmd()
  if (cmd === 'graph') return graphCmd(rest)
  if (cmd === 'addon') return addonCmd(rest)
  if (cmd === 'core') return coreCmd(rest)
  if (cmd === 'hook') {
    // Hooks always exit 1 on failure: exit 2 from a Stop hook would block the stop and could loop.
    try {
      // The global terminal hooks also fire in sessions the app started; the app's own plugin hooks handle those.
      if (rest.includes('--terminal') && process.env.DECISION_IDE_APP) return 0
      // Status hooks normally run out/cli/hook-activity.cjs directly (bin/signoff); this path does the same.
      if (rest[0] === 'activity') return activityHook(rest[1], hookInput(), Date.now())
      // The status line: the app answers it itself (main/cli-server.ts), as the signoff client asks; this path does the same.
      if (rest[0] === 'statusline') {
        console.log(await ownStatusLine(openStore(dbPath()), costTranscripts(), process.env.DECISION_IDE_SESSION || null, hookInput(), Date.now(), (line) => console.error(line)))
        return 0
      }
      return await hook(openStore(dbPath()), rest[0], rest.includes('--terminal'))
    } catch (e) {
      console.error(`signoff hook: ${(e as Error).message}`)
      return 1
    }
  }
  // subtask takes its action as the first word: signoff subtask add|set|list ...
  const sub = cmd === 'subtask' || cmd === 'run' || cmd === 'test' || cmd === 'comment' || cmd === 'team' || cmd === 'map' || cmd === 'finding' || cmd === 'gate' || (cmd === 'job' && !!rest[0] && !rest[0].startsWith('-')) ? rest.shift() : undefined
  const { values: o, positionals } = parseArgs({
    args: rest, allowPositionals: cmd === 'recall' || cmd === 'ask' || cmd === 'docs', strict: true,
    options: {
      session: { type: 'string' }, ticket: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' }, parent: { type: 'string' }, cwd: { type: 'string' }, base: { type: 'string' },
      state: { type: 'string' }, note: { type: 'string' }, id: { type: 'string', multiple: true }, question: { type: 'string' },
      option: { type: 'string', multiple: true }, recommend: { type: 'string' }, evidence: { type: 'string', multiple: true },
      ref: { type: 'string', multiple: true }, action: { type: 'string' }, command: { type: 'string', multiple: true }, found: { type: 'string', multiple: true }, skipped: { type: 'string', multiple: true }, force: { type: 'boolean' },
      review: { type: 'string' }, timeout: { type: 'string' }, interval: { type: 'string' }, open: { type: 'boolean' },
      text: { type: 'string' }, 'text-file': { type: 'string' }, done: { type: 'boolean' }, reason: { type: 'string' }, patch: { type: 'string' }, summary: { type: 'string' },
      'summary-file': { type: 'string' }, file: { type: 'string' }, change: { type: 'string' }, level: { type: 'string' }, item: { type: 'string' }, window: { type: 'string' }, every: { type: 'string' },
      decision: { type: 'string', multiple: true }, jira: { type: 'string' }, idx: { type: 'string' }, status: { type: 'string' }, limit: { type: 'string' },
      skill: { type: 'string' }, folder: { type: 'string' }, model: { type: 'string' }, piece: { type: 'string', multiple: true }, role: { type: 'string', multiple: true }, name: { type: 'string' }, workflow: { type: 'string' }, 'good-for': { type: 'string', multiple: true }, 'not-for': { type: 'string', multiple: true }, 'reads-only': { type: 'string', multiple: true }, of: { type: 'string' }, label: { type: 'string' }, group: { type: 'string' }, steps: { type: 'string' }, expected: { type: 'string' },
      // assumption: still accepted so older sessions' commands do not fail; no longer used (the checks list was removed).
      assumption: { type: 'string', multiple: true }, sensitive: { type: 'string', multiple: true },
      context: { type: 'string', multiple: true }, 'if-wrong': { type: 'string' }, draft: { type: 'string' }, 'draft-file': { type: 'string' },
      at: { type: 'string' }, elsewhere: { type: 'string' }, fixed: { type: 'string' }, disagree: { type: 'string' },
      goal: { type: 'string' }, criterion: { type: 'string', multiple: true }, 'out-of-scope': { type: 'string', multiple: true }, 'built-file': { type: 'string' },
      kind: { type: 'string' }, line: { type: 'string' }, module: { type: 'string' }, about: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' },
      entity: { type: 'string' }, key: { type: 'string' }, value: { type: 'string' }, options: { type: 'string' }, bind: { type: 'string' }, step: { type: 'string', multiple: true }, repo: { type: 'string' }, suggested: { type: 'boolean' }
    }
  })
  const db = openStore(dbPath())
  const sid = (): string => {
    const s = o.session || globalSession || process.env.CLAUDE_CODE_SESSION_ID
    if (!s) throw new Usage('no session id (pass --session or run inside Claude Code)')
    return s
  }
  const ids = (): string[] => {
    if (!o.id?.length) return []
    if (!o.ticket) throw new Usage('--id needs --ticket')
    return o.id.map((i) => b.decisionId(o.ticket!, i))
  }
  const req = (name: keyof typeof o): string => {
    const v = o[name]
    if (typeof v !== 'string' || !v) throw new Usage(`--${name} is required`)
    return v
  }
  // --command repeats for signoff gate propose; every other command takes one (the last one given).
  const command = (): string | undefined => o.command?.at(-1)
  // Who runs a command whose role is checked (signoff done, pass, finding, a gate command): inside a Claude session
  // it is that session (its environment), whatever --session says, as for selfAnswerBy. Elsewhere: --session.
  const actingSession = (): string | undefined => (insideClaudeSession() ? process.env.DECISION_IDE_SESSION || process.env.CLAUDE_CODE_SESSION_ID : undefined) || o.session || globalSession || process.env.CLAUDE_CODE_SESSION_ID
  const actor = (): string => actingSession() ?? sid() // sid() says that no session is known
  // --text-file keeps an answer's line breaks (points, paragraphs); --text is one shell argument.
  const text = (): string => (o['text-file'] ? readFileSync(o['text-file'], 'utf8') : req('text'))

  // Autonomy reads "is the plan approved": only an approval the app signed counts (SIGNOFF-61).
  const signed: Signed = ['post', 'propose', 'monitor', 'answer', 'settle'].includes(cmd)
    ? await yourPlans(db, [o.session || globalSession || process.env.CLAUDE_CODE_SESSION_ID, process.env.DECISION_IDE_SESSION])
    : () => false

  // Discuss mode (SIGNOFF-35): nothing is posted while the user is discussing; the session talks in the chat instead.
  if (['post', 'propose', 'plan', 'split', 'require', 'deliver'].includes(cmd ?? '') && db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(sid()) && getDiscuss(db, sid(), getSettings(db).discuss)) {
    throw new Usage(DISCUSS_POSTS_NOTHING)
  }
  switch (cmd) {
    case 'plan': {
      // Plan first: the whole plan as one approval card. Once approved, the session settles its handed-over items alone.
      const plan = readFileSync(req('file'), 'utf8')
      if (!plan.trim()) throw new Usage('the plan file is empty')
      const id = b.postDecision(db, {
        ticket: req('ticket'), number: (o.id || [])[0] || '', session: sid(), question: o.question || 'Approve the plan?',
        action: 'consent', draft: plan, item: PLAN_ITEM,
        context: ['Once approved, Claude implements inside this plan without asking. It stops for a surprise the plan does not cover, a failing test it cannot fix, or anything that always asks.']
      })
      console.log(id)
      return 0
    }
    case 'require': {
      // The requirement card (SIGNOFF-62): what done means. Only the user approves it, under any autonomy.
      if (!o.id?.length) throw new Usage('--id is required')
      const r = postRequirement(db, { ticket: req('ticket'), number: o.id[0], session: sid(), goal: req('goal'), criteria: o.criterion ?? [], outOfScope: o['out-of-scope'] })
      console.log(r.decision)
      console.log(`version ${r.version} of the requirement for ${r.plan}, ${r.criteria.length} ${r.criteria.length === 1 ? 'criterion' : 'criteria'}: waits for the user. Build nothing against it until they approve (signoff wait --ticket ${r.plan} --id ${r.decision.split('/')[1]})`)
      return 0
    }
    case 'requirement': {
      const plan = o.ticket?.toUpperCase() ?? planOf(db, sid())
      const signed = await signedRequirementNow(db, plan)
      console.log(standingLines(signed, standingOf(signed, requirementVersions(db, plan), cases(db, plan))).join('\n'))
      return 0
    }
    case 'deliver': {
      // The result card. The report is the app's: it checks the signature on the requirement and holds the spec runs.
      // This command only hands over Claude's own points and posts what comes back.
      if (!o.id?.length) throw new Usage('--id is required')
      const plan = req('ticket').toUpperCase()
      const built = readFileSync(req('built-file'), 'utf8')
      const bare = unlabelled(built)
      if (bare.length) throw new b.BoardError(`each point of what was built starts with [verified <file:line or test>] or [inferred]; not labelled:\n${bare.map((l) => '  ' + l).join('\n')}`)
      if (!labelledPoints(built).length) throw new b.BoardError('the built file has no points; write what was built as "- [verified <file:line or test>] ..." or "- [inferred] ..." lines')
      const r = await askApp<DeliveryReply>({ op: 'delivery', plan, session: sid(), built })
      if (!r) throw new b.BoardError(APP_CLOSED)
      if ('refused' in r) throw new b.BoardError(r.refused)
      const id = postResult(db, { ticket: plan, number: o.id[0], session: sid(), version: r.version, built, delivery: r.delivery })
      console.log(id)
      console.log(`${r.delivery.verdict.line}. Waits for the user: only they accept a result (signoff wait --ticket ${plan} --id ${id.split('/')[1]})`)
      return 0
    }
    case 'cost': {
      // Time and cost (SIGNOFF-62 step 4): read where it was recorded, like the app's chip and ticket page.
      const transcripts = costTranscripts()
      if (o.ticket) {
        const c = await ticketCostOf(db, o.ticket, transcripts)
        if (!c.sessions.length) throw new b.BoardError(`no session is recorded for ${c.ticket}`)
        console.log(costTable(`Time and cost of ${c.ticket}, ${c.sessions.length} ${c.sessions.length === 1 ? 'session' : 'sessions'}`, c.sessions, c.total).join('\n'))
      } else {
        console.log(costTable('Time and cost of this session', [await sessionCostOf(db, sid(), transcripts)], null).join('\n'))
        const ticket = (db.prepare('SELECT ticket FROM sessions WHERE id = ?').get(sid()) as { ticket: string | null }).ticket
        if (ticket) console.log(`Its ticket, with every session on it: signoff cost --ticket ${ticket}`)
      }
      return 0
    }
    case 'monitor': {
      // A session starts its own monitor once its PR is open, when after.monitor is handed to it (SIGNOFF-24).
      const d = delegate(db, sid(), 'after.monitor', getSettings(db).autonomy, signed)
      if (!d || !('by' in d)) { console.log(`waits for the user: ${d && 'reason' in d ? d.reason : 'after.monitor'}; they start it from Ship`); return 1 }
      const cwd = (db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(sid()) as { cwd: string | null } | undefined)?.cwd
      if (!cwd) throw new b.BoardError('this session has no folder')
      const repo = repoOfFolder(cwd)
      const pr = JSON.parse(execFileSync('gh', ['pr', 'view', '--json', 'number'], { cwd, encoding: 'utf8' })) as { number: number }
      const ticket = (db.prepare('SELECT ticket FROM sessions WHERE id = ?').get(sid()) as { ticket: string | null }).ticket
      const m = startMonitor(db, { session: sid(), repo, pr: pr.number, ticket, windowMinutes: Number(o.window ?? 60), checkMinutes: Number(o.every ?? 30) })
      console.log(`${m.id}: watching ${repo}#${pr.number} (started by ${d.by})`)
      return 0
    }
    case 'autonomy':
      console.log(autonomyBrief(getAutonomy(db, sid(), getSettings(db).autonomy)))
      if (getDiscuss(db, sid(), getSettings(db).discuss)) console.log(DISCUSS_BRIEF)
      return 0
    case 'register':
      // --parent: nest this session under another one (its id, or the first characters of it).
      // --cwd: move the session to another folder (SIGNOFF-29/D1); its branch is read from there.
      if (o.cwd && !existsSync(resolve(o.cwd))) throw new Usage(`no folder ${o.cwd}`)
      // Only where it works moves: Claude still starts in the folder it was started in (SIGNOFF-76).
      if (o.cwd) db.prepare('UPDATE sessions SET start_cwd = COALESCE(start_cwd, cwd) WHERE id = ?').run(sid())
      register(db, sid(), o, o.cwd ? resolve(o.cwd) : undefined)
      if (o.parent) b.setParent(db, sid(), b.sessionByPrefix(db, o.parent))
      // --base: pin the base Files changed diffs against (SIGNOFF-36-DIFF-BASE/D2); it must exist in the session's folder.
      if (o.base) {
        const { cwd } = db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(sid()) as { cwd: string }
        if (o.base !== 'auto' && !run('git', ['-C', cwd, 'rev-parse', '--verify', '--quiet', `${o.base}^{commit}`])) throw new Usage(`no ref ${o.base} in ${cwd}`)
        db.prepare('UPDATE sessions SET base_pin = ? WHERE id = ?').run(o.base === 'auto' ? null : o.base, sid())
      }
      console.log(JSON.stringify(db.prepare('SELECT * FROM sessions WHERE id = ?').get(sid())))
      return 0
    case 'status': {
      b.touchSession(db, sid(), { state: o.state as b.SessionState | undefined, note: o.note, description: o.description })
      console.log(JSON.stringify(db.prepare('SELECT * FROM sessions WHERE id = ?').get(sid())))
      return 0
    }
    case 'post': {
      if (!o.id?.length) throw new Usage('--id is required')
      if (o.action && !['consent', 'terminal'].includes(o.action)) throw new Usage('--action is consent or terminal')
      // --item: which autonomy item this falls under. If the session hands it to Claude, it is settled at once.
      // An action says what kind it is (SIGNOFF-72): without that neither the autonomy checklist nor "stop asking" can know it.
      if (o.action === 'consent' && !o.item) throw new b.BoardError(`say what kind of action this is with --item, several with a comma (--item ship.commit,ship.push):
${PHASES.flatMap((p) => p.items).filter((i) => !i.id.startsWith('plan.')).map((i) => `  ${i.id}: ${i.label}`).join('\n')}
always asks:
${LOCKED.map((i) => `  ${i.id}: ${i.label}`).join('\n')}
  ${NO_KIND}: none of these fits`)
      const item = o.item === NO_KIND ? undefined : kindsOf(o.item).join(',') || undefined
      const d = o.action === 'terminal' ? null : delegate(db, sid(), item, getSettings(db).autonomy, signed, alwaysHere(db, sid()))
      const id = b.postDecision(db, {
        ticket: req('ticket'), number: (o.id || [])[0] || '', session: sid(), question: req('question'),
        options: o.option, recommend: o.recommend, evidence: o.evidence, refs: o.ref,
        action: (o.action as 'consent' | 'terminal') || null, command: command(), force: o.force, level: o.level as b.Level | undefined,
        context: o.context, ifWrong: o['if-wrong'],
        draft: o['draft-file'] ? readFileSync(o['draft-file'], 'utf8') : o.draft,
        item: item ?? null, byClaude: d && 'by' in d ? d.by : null
      })
      console.log(id)
      if (d && 'by' in d) console.log(`settled by ${d.by}: go ahead, no need to wait`)
      else if (d) console.log(`waits for the user: ${d.reason}`)
      return 0
    }
    case 'split': {
      if (!o.id?.length) throw new Usage('--id is required')
      const pieces = (o.piece ?? []).map((p) => {
        const [title, ...task] = p.split('::')
        if (!task.length) throw new Usage(`--piece needs "Title :: what to do": ${p}`)
        return { title, task: task.join('::') }
      })
      console.log(proposeSplit(db, { session: sid(), ticket: req('ticket'), number: o.id[0], pieces, role: o.role?.[0] }))
      return 0
    }
    case 'team': {
      if (sub === 'list') { console.log(setupLines(db).join('\n')); return 0 }
      if (sub === 'use') {
        // One job per ticket (SIGNOFF-62): refused before anything changes when another session leads the ticket's job.
        const taken = whyNoJob(db, sid(), req('workflow'))
        if (taken) throw new b.BoardError(taken)
        const brief = leadWith(db, sid(), req('workflow'))
        console.log(brief.length ? brief.join('\n') : 'This session works solo now.')
        // A setup with stages is a factory: its job starts here.
        const job = startJob(db, sid(), `session ${sid()}`)
        if (job) console.log(`Job ${job.id} started. Signoff AI works out its stage from what is recorded; run signoff job to see where it stands and what to run next.`)
        else if (jobBrief(db, sid()).length) console.log('No job yet: this session has no ticket. Set one (signoff register --ticket <KEY>) and the job starts.')
        return 0
      }
      if (sub === 'propose') {
        if (!o.id?.length) throw new Usage('--id is required')
        if (!o.role?.length) throw new Usage('give at least one --role "role :: count|N :: what it does"')
        const team = o.role.map((r) => {
          const [role, count, ...does] = r.split('::').map((x) => x.trim())
          if (!role || !count || !does.length) throw new Usage(`--role needs "role :: count|N :: what it does": ${r}`)
          if (count !== 'N' && !/^\d+$/.test(count)) throw new Usage(`--role count is a number or N: ${r}`)
          // --reads-only: the role never edits code, so it gets no worktree (SIGNOFF-40-TEAMS/D1). Unlisted roles keep the
          // name rule (a "reviewer" still reads only).
          return { role, count: count === 'N' ? null : Number(count), does: does.join(' :: '), ...((o['reads-only'] ?? []).includes(role) ? { readsOnly: true } : {}) }
        })
        const unknown = (o['reads-only'] ?? []).filter((r) => !team.some((t) => t.role === r))
        if (unknown.length) throw new Usage(`--reads-only names no --role: ${unknown.join(', ')}`)
        const name = req('name')
        const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 41)
        console.log(proposeTeam(db, { session: sid(), ticket: req('ticket'), number: o.id[0], setup: { id, name, description: o.description ?? '', team, goodFor: o['good-for'], notFor: o['not-for'] } }))
        return 0
      }
      throw new Usage('signoff team list | use --workflow ID | propose ...')
    }
    case 'pass': {
      const of = req('of')
      console.log(`told: ${passPiece(db, actor(), of, o.summary ?? '', (await gateFromApp(db, of, false))?.fact ?? null)}`)
      return 0
    }
    case 'finding': {
      // The review loop (shared/review-findings.ts). Who may run each is checked there, from the store.
      const one = (): number => {
        const n = Number((o.id ?? [])[0]?.replace(/^#/, ''))
        if (!Number.isInteger(n)) throw new Usage('--id is the finding number, e.g. 3 or #3')
        return n
      }
      const toUser = (id: string): string => `not agreed after ${MAX_ROUNDS} rounds: put to the user as ${id}. Wait for the ruling (signoff wait --ticket ${id.split('/')[0]} --id ${id.split('/')[1]}); both of you are told what it is`
      if (sub === 'add') {
        // The files the piece changed: its branch against the branch it was cut from, read in its worktree.
        const of = req('of')
        const p = db.prepare('SELECT cwd, base_branch FROM sessions WHERE id = ?').get(of) as { cwd: string | null; base_branch: string | null } | undefined
        const changed = p?.cwd && p.base_branch ? (await runGit(p.cwd, ['diff', '--name-only', `${p.base_branch}...HEAD`])).split('\n').filter(Boolean) : []
        const f = addFinding(db, actor(), { of, at: req('at'), text: text(), elsewhere: o.elsewhere, changed })
        console.log(`#${f.id} recorded on ${findingPlace(f)}; not sent yet (signoff finding send --of ${of})`)
      } else if (sub === 'send') {
        const r = sendFindings(db, actor(), req('of'))
        console.log('escalated' in r ? toUser(r.escalated) : `sent to ${req('of')} alone, round ${r.round} of ${MAX_ROUNDS}: ${r.sent.map((f) => `#${f.id}`).join(', ')}`)
      } else if (sub === 'close') console.log(`#${closeFinding(db, actor(), one()).id} closed`)
      else if (sub === 'reopen') {
        const r = reopenFinding(db, actor(), one(), text())
        console.log(r.escalated ? toUser(r.escalated) : `#${r.finding.id} open again; it goes out with signoff finding send --of ${r.finding.piece}`)
      } else if (sub === 'withdraw') console.log(`#${withdrawFinding(db, actor(), one(), text()).id} withdrawn`)
      else if (sub === 'answer') {
        const f = answerFinding(db, actor(), one(), { fixed: o.fixed, disagree: o.disagree })
        console.log(`#${f.id} ${f.state}`)
      } else if (sub === 'list') console.log(findingLines(db, actor(), o.of).join('\n') || 'no findings')
      else throw new Usage('finding add | send | close | reopen | withdraw | answer | list')
      return 0
    }
    case 'job': {
      // A factory job (SIGNOFF-62). Reads only: the stage is worked out from the facts here, and only the app writes
      // down what it saw. No word of this command moves a job.
      const me = o.session || globalSession || process.env.CLAUDE_CODE_SESSION_ID || ''
      if (!o.ticket && !me) throw new Usage('--ticket is required outside a session')
      const ticket = (o.ticket ?? planOf(db, me)).toUpperCase()
      if (sub === 'unverified') {
        if (!o.id?.length) throw new Usage('--id is required')
        if (me && db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(me) && getDiscuss(db, me, getSettings(db).discuss)) throw new Usage(DISCUSS_POSTS_NOTHING)
        const criteria = (o.criterion ?? []).map(Number)
        if (criteria.some((n) => !Number.isInteger(n))) throw new Usage('--criterion is a number: a criterion of the signed requirement (signoff requirement lists them)')
        const id = postUnverified(db, { ticket, number: o.id[0], session: sid(), criteria, reason: o.reason ?? '', signed: await signedRequirementNow(db, ticket) })
        console.log(id)
        console.log(`waits for the user: only they accept a criterion as not verified (signoff wait --ticket ${ticket} --id ${id.split('/')[1]})`)
        return 0
      }
      if (sub && sub !== 'events') throw new Usage('signoff job [--ticket K] | events [--ticket K] | unverified --ticket K --id Dn --criterion N --reason R')
      const job = jobOf(db, ticket)
      if (!job) throw new b.BoardError(`no job for ${ticket}. A job starts when a session leads a team setup with stages: signoff team use --workflow <id> (signoff team list shows them)`)
      if (sub === 'events') { console.log(eventLines(jobEvents(db, job.id)).join('\n')); return 0 }
      // Which approvals are yours: only the app can tell (it checks its signature).
      const yours = new Set<string>()
      const ended = job.state === 'done' || job.state === 'stopped'
      for (const card of ended ? [] : cardsToCheck(db, ticket)) {
        const r = await askApp<WhoReply>({ op: 'who', kind: 'decision', ref: card })
        if (!r) throw new b.BoardError(APP_CLOSED)
        if (r.who === 'user') yours.add(card)
      }
      // Which gate runs are the app's own: only the app can tell (it sealed them).
      const sealed = new Set<number>()
      for (const p of ended ? [] : piecesOf(db, job.lead_session).filter((x) => x.editsCode)) {
        const r = await askApp<GateSealsReply>({ op: 'gate-seals', session: p.id })
        if (!r) throw new b.BoardError(APP_CLOSED)
        for (const id of r.sealed) sealed.add(id)
      }
      console.log(jobLines(db, jobView(db, job, { signed: (id) => yours.has(id), sealed: (run) => sealed.has(run.id) }), me).join('\n'))
      return 0
    }
    case 'comment': {
      if (sub === 'reply') {
        // --id repeats for decisions, so it arrives as a list here too; a comment takes one.
        if (!o.id?.length) throw new Usage('--id is required')
        const id = Number(o.id[0].replace(/^#?c/i, ''))
        if (!Number.isInteger(id)) throw new Usage('--id is the comment number, e.g. 12 or c12')
        const c = replyComment(db, id, text())
        console.log(`#c${c.id} answered`)
      } else if (sub === 'list') for (const c of openComments(db, sid())) console.log(`#c${c.id} ${visualAnchor(c) ? `visual '${visualAnchor(c)!.title}' → '${visualAnchor(c)!.label}'` : `${c.path}:${c.start_line}-${c.end_line}`} ${c.text.split('\n')[0]}`)
      else throw new Usage('comment reply | list')
      return 0
    }
    case 'test': {
      const plan = planOf(db, sid())
      const line = (c: { idx: number; status: string; title: string; verified_by: string | null; criterion: number | null; criterion_version: number | null }): string =>
        `#${c.idx} [${c.status}${c.verified_by ? ` by ${c.verified_by}` : ''}] ${c.title}${c.criterion === null ? '' : `  (criterion ${c.criterion} of requirement version ${c.criterion_version})`}`
      // --criterion N: the criterion of the signed requirement this case proves. Refused when N is not one of them.
      const criterion = o.criterion?.length ? Number(o.criterion[0]) : null
      if (o.criterion?.length && (o.criterion.length > 1 || !Number.isInteger(criterion))) throw new Usage('--criterion is one number: a criterion of the signed requirement (signoff requirement lists them)')
      const signedNow = criterion === null ? null : await signedRequirementNow(db, plan)
      if (sub === 'add') {
        console.log(line(db.transaction(() => {
          const c = addCase(db, plan, { title: req('title'), steps: o.steps, expected: o.expected })
          if (criterion !== null) tieCase(db, plan, c.idx, criterion, signedNow)
          return cases(db, plan).find((x) => x.idx === c.idx)!
        })()))
      } else if (sub === 'set') {
        const idx = Number(req('idx'))
        if (!Number.isInteger(idx)) throw new Usage('--idx is a number')
        if (!o.status && criterion === null) throw new Usage('test set needs --status, --criterion or both')
        console.log(line(db.transaction(() => {
          if (criterion !== null) tieCase(db, plan, idx, criterion, signedNow)
          // The session is recorded with the status, so the result can tell the builder's own check from another's.
          // Inside a Claude session it is that session, whatever --session says: a builder cannot record a check as the verifier.
          return o.status ? setCase(db, plan, idx, { status: o.status as CaseStatus, by: 'claude', session: actor(), evidence: o.evidence?.join('\n') ?? null }) : cases(db, plan).find((x) => x.idx === idx)!
        })()))
      } else if (sub === 'list') for (const c of cases(db, plan)) console.log(line(c))
      else throw new Usage('test add | set | list')
      return 0
    }
    case 'run': {
      let root = resolve(o.folder ?? workingFolder())
      if (o.group && !GROUPS.includes(o.group as TaskGroup)) throw new Usage(`--group is one of ${GROUPS.join(', ')}`)
      // A gate command belongs to the repo, not to one worktree of it: kept under the main checkout, where the app
      // looks when it runs the gate.
      // - No session sets or changes a gate, the lead included: it would be setting the check its own team must
      //   pass. A session proposes it as a card (signoff gate propose) and the app saves what the user approves.
      // - From your own terminal it works. A team member named there with --session is still refused.
      const gate = sub === 'add' ? o.group === GATE_GROUP : sub === 'remove' && customRuns(db, root).concat(await repoRootOf(root).then((r) => customRuns(db, r), () => [])).some((r) => r.group === GATE_GROUP && r.label === o.label)
      if (gate) {
        if (insideClaudeSession()) throw new b.BoardError('a session does not set or change a repo\'s gate. Propose it as one card the user signs: signoff gate suggest, then signoff gate propose')
        const me = actingSession() // none: your own terminal
        const s = me ? db.prepare('SELECT role, parent_id FROM sessions WHERE id = ?').get(me) as { role: string | null; parent_id: string | null } | undefined : undefined
        if (s?.role && s.parent_id) throw new b.BoardError('a team member does not change the gate its own piece must pass: the user sets the gate commands, or approves a gate card (signoff gate propose)')
        root = await repoRootOf(root).catch(() => { throw new b.BoardError(`${root} is not inside a git repository: a gate command belongs to a repo`) })
      }
      if (sub === 'add') {
        if (!command()) throw new Usage('--command is required')
        addRun(db, root, { label: req('label'), command: command()!, group: (o.group as TaskGroup | undefined) ?? 'other' })
      }
      else if (sub === 'remove') removeRun(db, root, req('label'))
      else if (sub !== 'list') throw new Usage('run add | list | remove')
      for (const r of customRuns(db, root)) console.log(`${r.group}\t${r.label}\t${r.command}`)
      return 0
    }
    case 'gate': {
      // A repo's gate is proposed, never set, by a session (shared/gate-setup.ts). Both read the repo's files only.
      const folder = resolve(o.folder ?? workingFolder())
      const repo = await repoRootOf(folder).catch(() => { throw new b.BoardError(`${folder} is not inside a git repository: a gate belongs to a repo`) })
      const set = gateCommands(db, repo)
      if (sub === 'suggest') {
        const found = gateCandidates(repo)
        console.log(set.length ? `Gate of ${repo} today: ${set.map((c) => `${c.label} (${c.command})`).join(', ')}` : `No gate is set for ${repo}.`)
        if (!found.length) {
          console.log('No check found: its package.json, Makefile, bin/, Gemfile, pyproject.toml, go.mod and CI files name no test, lint, type or build command. Propose nothing from a guess: ask the user how this repo is checked.')
          return 0
        }
        console.log('Checks its files name (kind, label, command, where it is named). Nothing was run:')
        for (const c of found) console.log(`${c.kind}\t${c.label}\t${c.command}\t${c.source}`)
        console.log('Read the CI config and the repo\'s docs to confirm, then propose the ones that should gate a hand-over as one card:\n  signoff gate propose --ticket <KEY> --id D<n> --command "label :: command" --found "label :: path:line" [--command ... --found ...] [--skipped "command :: why it is left out"]')
        return 0
      }
      if (sub !== 'propose') throw new Usage('gate suggest [--folder F] | propose --ticket K --id Dn --command "label :: command" --found "label :: path:line" ...')
      if (!o.id?.length) throw new Usage('--id is required')
      if (db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(sid()) && getDiscuss(db, sid(), getSettings(db).discuss)) throw new Usage(DISCUSS_POSTS_NOTHING)
      const id = postGateSetup(db, { ticket: req('ticket'), number: o.id[0], session: sid(), repo, commands: o.command ?? [], found: o.found ?? [], skipped: o.skipped, context: o.context }, sourceProblem)
      console.log(id)
      console.log(`waits for the user: only they approve a repo's gate, and Signoff AI saves it when they do (signoff wait --ticket ${id.split('/')[0]} --id ${id.split('/')[1]}). Until then the gate stays as it is${set.length ? '' : ': not set'}`)
      return 0
    }
    case 'done': {
      // A piece that edits code goes through the gate first (shared/gate.ts): the app runs it on the piece's commit.
      const summary = req('summary')
      checkHandOver(db, actor(), summary)
      const g = await gateFromApp(db, actor(), true)
      if (g?.fact.state === 'red') throw new b.BoardError(redGateText(g.fact, g.runs))
      console.log(`told: ${finishPiece(db, actor(), summary, g?.fact ?? null).join(', ')}`)
      if (g) console.log(`${gateLine(g.fact)}${g.reused ? ' (already run on this commit, not run again)' : ''}`)
      return 0
    }
    case 'wait':
      return o.review ? await waitReview(db, sid(), o.review, o) : await waitDecisions(db, sid(), ids(), o)
    case 'inbox':
      for (const m of b.popMessages(db, sid(), 'inbox')) console.log(m.text)
      return 0
    case 'list':
      for (const line of decisionLines(db, o.ticket, o.open)) console.log(line)
      return 0
    case 'answer':
      // Only for a decision that still waits.
      // - Inside a session (selfAnswerBy): one its autonomy hands to Claude, recorded as Claude's.
      // - From your own terminal: the app asks you to confirm it in a dialog and signs it. Nothing else can make an
      //   answer of yours, so with the app closed there is nothing to record.
      for (const id of ids()) {
        const by = selfAnswerBy(db, id, 'answer', signed)
        const d = db.prepare('SELECT status FROM decisions WHERE id = ?').get(id) as { status: string } | undefined
        if (!d) throw new b.BoardError(`no decision ${id}`)
        if (d.status !== 'open') throw new b.BoardError(`${id} is ${d.status}, not open`)
        if (by) b.answer(db, id, req('text'), by)
        else {
          const r = await askApp<AnswerReply>({ op: 'answer', id, text: req('text') })
          if (!r) throw new b.BoardError('Signoff AI is not running, and only the app can record your answer. Open it, then answer on the card or run this again.')
          if (!r.answered) throw new b.BoardError(`${id} was not answered: it was not confirmed in Signoff AI`)
        }
      }
      console.log('ok')
      return 0
    case 'ack':
      for (const id of ids()) b.ack(db, id, sid())
      console.log('ok')
      return 0
    case 'reply':
      for (const id of ids()) b.addToThread(db, id, sid(), text())
      console.log('ok')
      return 0
    case 'settle':
      for (const id of ids()) {
        // From your own terminal too, a settle is recorded as "decided in the chat", which never counts for an action,
        // a plan or an always-ask item (shared/proof.ts): those are answered on the card, or with signoff answer.
        if (!selfAnswerBy(db, id, 'settle', signed) && onlyTheUserAnswers(db, id)) throw new b.BoardError(`${id} is only the user's to answer: answer it on its card, or run signoff answer (Signoff AI asks you to confirm it)`)
        settle(db, id, sid(), text(), !!o.done)
      }
      console.log('ok')
      return 0
    case 'withdraw': {
      // A review id passed as --id (R-n) is withdrawn as a review: the decision syntax is the easy one to reach for.
      const isReview = (i: string): boolean => /^R-\d+$/i.test(i)
      for (const r of [...(o.review ? [o.review] : []), ...(o.id ?? []).filter(isReview)]) b.withdrawReview(db, r.toUpperCase(), sid(), req('reason'))
      const decisions = (o.id ?? []).filter((i) => !isReview(i))
      if (decisions.length && !o.ticket) throw new Usage('--id needs --ticket')
      for (const i of decisions) b.withdraw(db, b.decisionId(o.ticket!, i), sid(), req('reason'))
      console.log('ok')
      return 0
    }
    case 'propose': {
      const summary = o['summary-file'] ? readFileSync(o['summary-file'], 'utf8') : o.summary || ''
      // Every point says whether it was checked (SIGNOFF-44-REVIEW/D4); nothing is posted otherwise.
      const bare = unlabelled(summary)
      if (bare.length) throw new b.BoardError(`each summary point starts with [verified <file:line or test>] or [inferred]; not labelled:\n${bare.map((l) => '  ' + l).join('\n')}`)
      const patch = readFileSync(req('patch'), 'utf8')
      // Sensitive (D1): the folder's rules on the patch, plus Claude's own reasons. Claude can add, never remove.
      const cwd = (db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(sid()) as { cwd: string | null } | undefined)?.cwd ?? workingFolder()
      const hits = match(rulesFor(getSettings(db).sensitiveRules, cwd), b.splitPatch(patch, o.file).map((c) => c.file), addedLines(patch))
      const mine = (o.sensitive ?? []).map((x) => x.trim()).filter(Boolean)
      // Your own label must point at something you can look at: a sensitive review never leaves the user's list by itself.
      const inPatch = b.splitPatch(patch, o.file).map((c) => c.file)
      const vague = mine.find((why) => !inPatch.some((f) => why.includes(f) || why.includes(f.split('/').pop()!)))
      if (vague) throw new b.BoardError(`--sensitive names a file of this change and the risk in it, such as "${inPatch[0]}: people could lose access". Not naming one: "${vague}". Leave --sensitive out when there is no such file; the user's own rules still apply.`)
      const sensitive: Hit[] = [...hits, ...(mine.length ? [{ area: 'claude' as const, why: mine }] : [])]
      // What else the change touches, from the repo's code graph (SIGNOFF-46-GRAPH); skipped with a reason when there is none.
      const files = b.splitPatch(patch, o.file).map((c) => c.file)
      const top = run('git', ['-C', cwd, 'rev-parse', '--show-toplevel'])
      const graph = top ? impactOf(top, files) : { skipped: 'not in a git repo' as const }
      const impact = 'impact' in graph ? graph.impact : null
      const r = b.addReview(db, { ticket: req('ticket'), session: sid(), title: req('title'), summary, patch, defaultFile: o.file, sensitive, checks: [], impact, updates: o.review })
      console.log(r.id)
      for (const c of r.changes) console.log(`  ${c.id} ${c.file}` + (r.version > 1 && !r.updated.includes(c.id) ? ' (same diff as before)' : ''))
      if (r.version > 1) console.log(`updates ${r.id} in place (version ${r.version}): it is still open, keep waiting on it`)
      if (r.removed.length) console.log(`no longer in it: ${r.removed.join(', ')}`)
      // Said only when there is something to say: no graphify or no graph for this repo is the usual case, kept quiet.
      if (impact) console.log(`also affects ${impact.files.length + impact.more} file${impact.files.length + impact.more === 1 ? '' : 's'} outside the diff (code graph)`)
      else if ('failed' in graph) console.log(graph.failed)
      const siblings = impact?.related ? impact.related.files.length + impact.related.more : 0
      if (siblings) console.log(`related paths not changed: ${siblings} file${siblings === 1 ? '' : 's'} call what your diff calls; intended? (code graph)`)
      // impl.reviews handed to Claude: accepted at once and recorded as such, so the session does not wait.
      // A sensitive review always waits for the user, whatever the autonomy (D2).
      if (sensitive.length) {
        console.log(`sensitive (${sensitive.map((h) => h.area).join(', ')}): waits for the user`)
        return 0
      }
      // A new version of a review that was put to the user stays the user's, whatever the autonomy is now.
      if (r.version > 1) return 0
      const auto = delegate(db, sid(), 'impl.reviews', getSettings(db).autonomy, signed)
      if (auto && 'by' in auto) { acceptByClaude(db, r.id, auto.by); console.log(`accepted by ${auto.by}: apply it now, no need to wait`) }
      return 0
    }
    case 'review': {
      const id = (o.id || [])[0]
      if (!id) throw new Usage('--id is required')
      printReview(db, id)
      return 0
    }
    case 'review-reply': {
      const id = (o.id || [])[0]
      if (!id) throw new Usage('--id is required')
      b.reviewReply(db, id, req('change'), sid(), text())
      console.log('ok')
      return 0
    }
    case 'ask': {
      const q = positionals.join(' ')
      if (!q.trim() && !o.skill) throw new Usage('ask needs a question or --skill')
      // Default folder: the one open in the app.
      const ws = db.prepare("SELECT value FROM settings WHERE key = 'workspace'").get() as { value: string } | undefined
      const r = runAsk(q, { skill: o.skill, model: o.model, db: dbPath(), folder: o.folder ?? (ws ? (JSON.parse(ws.value) as { current: string | null }).current : null) })
      console.log(r.out)
      return r.code === 0 ? 0 : 1
    }
    case 'recall': {
      const q = positionals.join(' ')
      if (!q.trim()) throw new Usage('recall needs words to search for')
      const hits = search(db, q, { ticket: o.ticket, limit: Number(o.limit ?? 10) })
      if (!hits.length) console.log('nothing found')
      for (const h of hits) console.log(`[${h.kind} ${h.kind === 'chat' ? h.session?.slice(0, 8) : h.ref}${h.ticket ? ' · ' + h.ticket : ''} · ${h.at.slice(0, 10)}] ${h.title}: ${h.snippet.replace(/\s+/g, ' ')}`)
      return 0
    }
    case 'docs': {
      const dir = getSettings(db).flowDocs
      if (!dir) throw new Usage('no flow docs folder is set (Signoff AI Settings → Flow docs)')
      const [sub, ...words] = positionals
      if (sub === 'for') {
        if (!words[0]) throw new Usage('signoff docs for <file>')
        const abs = resolve(words[0])
        const top = run('git', ['-C', dirname(abs), 'rev-parse', '--show-toplevel'])
        const file = top ? relativePath(top, existsSync(abs) ? realpathSync(abs) : abs) : words[0]  // git prints real paths
        const hits = anchorsFor(indexDocs(dir).anchors, file)
        if (!hits.length) { console.log(`No flow doc is anchored on ${file}. Try: signoff docs find <words>`); return 0 }
        for (const a of hits) console.log(`${a.doc}:${a.docLine}  [${a.heading || 'top'}]  -> ${a.file}${a.start ? `:${a.start}${a.end && a.end !== a.start ? `-${a.end}` : ''}` : ''}`)
        console.log(`Read: cat "${dir}/<doc>"`)
        return 0
      }
      if (sub === 'find') {
        const hits = findDocs(dir, words)
        if (!hits.length) { console.log('No flow doc matches. If none covers this, say so and continue as normal.'); return 0 }
        for (const d of hits) console.log(`${d.doc}${d.headings.length ? `  (${d.headings.slice(0, 6).join(' · ')})` : ''}`)
        console.log(`Read: cat "${dir}/<doc>"`)
        return 0
      }
      if (sub === 'touched') {
        // Changed on this branch (against its base) plus uncommitted and new files.
        const baseRef = ['origin/HEAD', 'origin/main', 'main', 'master'].find((r) => run('git', ['rev-parse', '--verify', '--quiet', r]))
        const files = new Set([
          ...(baseRef ? run('git', ['diff', '--name-only', `${baseRef}...HEAD`]).split('\n') : []),
          ...run('git', ['diff', '--name-only', 'HEAD']).split('\n'),
          ...run('git', ['ls-files', '--others', '--exclude-standard']).split('\n')
        ].filter(Boolean))
        const hits = touchedDocs(indexDocs(dir).anchors, [...files])
        if (!hits.length) { console.log('No flow doc is anchored on the files you changed.'); return 0 }
        for (const d of hits) console.log(`${d.doc}  <- ${d.files.join(', ')}`)
        return 0
      }
      if (sub === 'verify') {
        const v = verifyDocs(dir)
        for (const x of v.broken) console.log(`${x.doc}:${x.docLine}  ${x.anchor}  ${x.problem}`)
        console.log(`${v.checked} anchors checked, ${v.broken.length} broken${v.skipped ? `, ${v.skipped} not checked (outside docs-meta.json prefixes)` : ''}.`)
        return v.broken.length ? 1 : 0
      }
      throw new Usage('signoff docs for <file> | find <words> | touched | verify')
    }
    case 'map':
      return mapCmd(db, sub, o, sid)
    case 'subtask': {
      const line = (s: tk.Subtask): string => `${s.ticket} #${s.idx} [${s.status}] ${s.title}` + (s.jira_key ? ` (${s.jira_key})` : '') + (s.decisions.length ? `  implements ${s.decisions.join(', ')}` : '') + (s.branch ? `  on ${s.branch}` : '')
      if (sub === 'add') {
        // A plan can start in any session: the ticket is set up here (in this folder) when the app has not seen it yet.
        if (!db.prepare('SELECT 1 FROM tickets WHERE key = ?').get(req('ticket').toUpperCase())) tk.createTicket(db, { key: req('ticket'), folder: workingFolder(), strategy: getSettings(db).branching })
        console.log(line(tk.addSubtask(db, req('ticket'), { title: req('title'), decisions: o.decision, jira: o.jira })))
      }
      else if (sub === 'set') {
        const idx = Number(req('idx'))
        if (!Number.isInteger(idx)) throw new Usage('--idx is a number')
        console.log(line(tk.updateSubtask(db, req('ticket'), idx, { status: o.status as tk.SubtaskState | undefined, jira_key: o.jira })))
      } else if (sub === 'list') for (const s of tk.subtasks(db, req('ticket'))) console.log(line(s))
      else throw new Usage('subtask add | set | list')
      return 0
    }
    default:
      throw new Usage(`unknown command ${cmd}\n${USAGE}`)
  }
}

// signoff map (SIGNOFF-51, God mode beta): Claude records what it learned about the repo on its project map.
// - The map belongs to the repo's main checkout (worktrees share it); files are read in this session's own checkout.
// - add is verified only when the file has the name within NEAR lines of --line; otherwise it is stored as inferred.
// - add --suggested --reason: a candidate the user accepts or dismisses in the Map tab ("where else could this fit?").
type MapOpts = { suggested?: boolean; reason?: string; repo?: string; name?: string; kind?: string; file?: string; line?: string; module?: string; about?: string; from?: string; to?: string; label?: string; entity?: string; key?: string; value?: string; options?: string; bind?: string; title?: string; step?: string[] }
function mapCmd(db: Store, sub: string | undefined, o: MapOpts, sid: () => string): number {
  const need = (name: keyof MapOpts): string => {
    const v = o[name]
    if (typeof v !== 'string' || !v.trim()) throw new Usage(`--${name} is required`)
    return v
  }
  // The repo: --repo; else the session's folder; else the folder this command runs in (a session started in a folder
  // that holds several repos, then cd'd into one).
  const sessionFolder = (db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(sid()) as { cwd: string | null } | undefined)?.cwd ?? null
  const topOf = (folder: string | null): string | null => (folder && existsSync(folder) ? run('git', ['-C', folder, 'rev-parse', '--show-toplevel']) || null : null)
  const top = o.repo ? topOf(resolve(o.repo)) : topOf(sessionFolder) ?? topOf(workingFolder())
  if (!top) {
    if (o.repo) throw new b.BoardError(`not a git repo: ${o.repo}`)
    throw new b.BoardError(`not in a git repo: ${sessionFolder ?? workingFolder()} (run it inside the repo, or pass --repo <path>)`)
  }
  const repo = repoKey(top, run('git', ['-C', top, 'rev-parse', '--path-format=absolute', '--git-common-dir']))
  if (sub === 'add') {
    const kind = need('kind')
    if (!(KINDS as readonly string[]).includes(kind)) throw new Usage(`--kind is one of ${KINDS.join(', ')}`)
    const line = Number(need('line'))
    if (!Number.isInteger(line) || line < 1) throw new Usage('--line is a line number')
    const given = need('file')
    const file = isAbsolute(given) ? relativePath(top, given) : slashed(given).replace(/^\.\//, '')
    if (o.reason !== undefined && !o.suggested) throw new Usage('--reason goes with --suggested')
    const suggested = o.suggested ? { reason: need('reason') } : undefined
    const verified = foundAt(top, file, line, need('name'))
    const e = upsertEntity(db, { repo, module: o.module, kind: kind as Kind, name: need('name'), file, line, about: o.about, source: 'claude', verified, session: sid(), suggested })
    console.log(`#${e.id} ${e.name}: ${e.status === 'accepted' ? '' : `${e.status}, `}${e.verified ? `verified (${file}:${line})` : `inferred (${e.name} is not within ${NEAR} lines of ${file}:${line})`}`)
    return 0
  }
  if (sub === 'link') {
    const l = addLink(db, { from: findEntity(db, repo, need('from')).id, to: findEntity(db, repo, need('to')).id, label: need('label'), source: 'claude', session: sid() })
    console.log(`link ${l.id}: ${need('from')} -> ${need('to')} (${l.label})`)
    return 0
  }
  if (sub === 'prop') {
    const options = o.options ? o.options.split(',').map((x) => x.trim()).filter(Boolean) : []
    const p = setProperty(db, { entity: findEntity(db, repo, need('entity')).id, key: need('key'), label: need('label'), value: need('value'), options, bind: need('bind'), session: sid() })
    console.log(`${p.key} = ${p.value} @ ${p.bind}`)
    return 0
  }
  if (sub === 'trace') {
    const steps = (o.step ?? []).map((s) => {
      const [ref, ...label] = s.split('::')
      if (!label.length || !ref.trim()) throw new Usage(`--step needs "entity :: label": ${s}`)
      return { entity: findEntity(db, repo, ref).id, label: label.join('::').trim() }
    })
    const t = addTrace(db, { repo, title: need('title'), steps, session: sid() })
    console.log(`trace ${t.id}: ${t.title} (${t.steps.length} steps, inferred)`)
    return 0
  }
  if (sub === 'show') {
    console.log(mapLines(readMap(db, repo)).join('\n'))
    return 0
  }
  throw new Usage('signoff map add | link | prop | trace | show')
}

type Opts = { timeout?: string; interval?: string }
const sleep = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

// Said once per card: it has an answer that does not count (shared/proof.ts), so the wait goes on.
const notCounted = new Set<string>()
function sayNotCounted(ref: string): void {
  if (notCounted.has(ref)) return
  notCounted.add(ref)
  console.error(`signoff: ${ref} has an answer that Signoff AI did not sign (written from outside the app, or the app is not running): still waiting for the user`)
}

// Exit 0 with JSON lines when every listed decision is settled or a board message arrives; exit 2 on timeout (re-arm).
// An answer counts when it is the user's (signed by the app) or Claude's own to record; `by` says which. One that is
// neither is still open.
async function waitDecisions(db: Store, s: string, ids: string[], o: Opts): Promise<number> {
  const status = (id: string): Record<string, string> | undefined => db.prepare('SELECT * FROM decisions WHERE id = ?').get(id) as Record<string, string> | undefined
  const missing = ids.filter((i) => !status(i))
  if (missing.length) throw new b.BoardError(`unknown decision(s) ${missing.join(', ')}`)
  b.touchSession(db, s, { state: 'waiting', note: ids.length ? `waiting on ${ids.join(', ')}` : 'waiting for a board message' })
  const deadline = Date.now() + Number(o.timeout || 3000) * 1000
  for (;;) {
    const ds = ids.map((i) => status(i)!)
    const by = new Map<string, Who | null>()
    for (const d of ds) if (claimsAnswer(db, 'decision', d.id)) by.set(d.id, await whoAnswered(db, 'decision', d.id))
    const open = (d: Record<string, string>): boolean => d.status === 'open' || by.get(d.id) === null
    for (const d of ds) if (d.status !== 'open' && open(d)) sayNotCounted(d.id)
    const settled = ids.length > 0 && !ds.some(open)
    if (settled || b.pendingMessages(db, s).length) {
      const msgs = b.popMessages(db, s, 'wait')
      b.touchSession(db, s, { state: 'working', note: settled ? 'answers received' : 'board message received' })
      for (const m of msgs) console.log(JSON.stringify({ type: 'message', text: m.text, at: m.created_at }))
      if (settled) {
        for (const d of ds)
          console.log(JSON.stringify(d.status === 'withdrawn'
            ? { type: 'withdrawn', id: d.id, reason: d.withdrawn_reason }
            : { type: 'answer', id: d.id, answer: d.answer, answered_at: d.answered_at, by: by.get(d.id) }))
      } else {
        const still = ds.filter(open).map((d) => d.id)
        if (still.length) console.log(JSON.stringify({ type: 'still_open', ids: still }))
      }
      return 0
    }
    if (Date.now() > deadline) {
      console.log(JSON.stringify({ type: 'timeout', still_open: ds.filter(open).map((d) => d.id) }))
      return 2
    }
    sleep(Number(o.interval || 2) * 1000)
  }
}

// The kinds the user said to stop asking for in this session's project. Not in a git repo: none.
function alwaysHere(db: Store, session: string): (item: string) => boolean {
  const { standing } = getSettings(db)
  if (!standing.some((x) => x.on)) return () => false
  const cwd = (db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(session) as { cwd: string | null } | undefined)?.cwd
  const common = cwd ? run('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir']) : null
  // The main checkout, the same for every worktree of it (main/workspace.ts mainCheckout).
  const project = common?.trim() ? dirname(common.trim()) : null
  return (item) => allowedHere(standing, project, item)
}

// The same rule for a review: accepted or changes requested counts when the user submitted it in the app, or Claude
// accepted its own under impl.reviews. Dismissed and replaced allow nothing, so they pass as they are.
async function waitReview(db: Store, s: string, rid: string, o: Opts): Promise<number> {
  const review = (): Record<string, string> | undefined => db.prepare('SELECT * FROM reviews WHERE id = ?').get(rid) as Record<string, string> | undefined
  if (!review()) throw new b.BoardError(`unknown review ${rid}`)
  b.touchSession(db, s, { state: 'waiting', note: `waiting on review ${rid}` })
  const deadline = Date.now() + Number(o.timeout || 3000) * 1000
  for (;;) {
    const r = review()!
    const by = claimsAnswer(db, 'review', rid) ? await whoAnswered(db, 'review', rid) : undefined
    const open = r.status === 'open' || by === null
    if (r.status !== 'open' && open) sayNotCounted(rid)
    if (!open || b.pendingMessages(db, s).length) {
      const msgs = b.popMessages(db, s, 'wait')
      b.touchSession(db, s, { state: 'working', note: `review ${rid} ${open ? 'open' : r.status}` })
      for (const m of msgs) console.log(JSON.stringify({ type: 'message', text: m.text, at: m.created_at }))
      const changes = db.prepare('SELECT change_id AS id, file, verdict, comment FROM review_changes WHERE review_id = ? ORDER BY rowid').all(rid) as Record<string, string>[]
      console.log(JSON.stringify(!open
        ? { type: 'review', id: rid, status: r.status, note: r.note, changes, ...(by ? { by } : {}) }
        : { type: 'still_open', review: rid, changes_asked: changes.filter((c) => c.verdict === 'reject').map((c) => ({ id: c.id, file: c.file, change: c.comment })), questions: changes.filter((c) => c.verdict === 'question').map((c) => ({ id: c.id, file: c.file, question: c.comment })) }))
      return 0
    }
    if (Date.now() > deadline) {
      console.log(JSON.stringify({ type: 'timeout', review: rid }))
      return 2
    }
    sleep(Number(o.interval || 2) * 1000)
  }
}

function printReview(db: Store, rid: string): void {
  const r = db.prepare('SELECT * FROM reviews WHERE id = ?').get(rid) as Record<string, string> | undefined
  if (!r) throw new b.BoardError(`no review ${rid}`)
  console.log(`${r.id} [${r.status}] ${r.title}`)
  if (r.note) console.log(`  overall note: ${r.note}`)
  for (const c of db.prepare('SELECT * FROM review_changes WHERE review_id = ? ORDER BY rowid').all(rid) as Record<string, string>[])
    console.log(`  ${c.change_id} ${c.file}: ${c.verdict}` + (c.comment ? ` — ${c.comment}` : ''))
}

// Ends the process itself, once what it printed is out. Run by the app (an Electron utility process, main/cli-child.ts)
// the command would otherwise never end: the link to the app keeps such a process alive after its work is done.
const end = (code: number): void => void process.stdout.write('', () => process.stderr.write('', () => process.exit(code)))
namePathPlainly()
main(process.argv.slice(2)).then(end, (e: unknown) => {
  const parseError = String((e as { code?: string }).code || '').startsWith('ERR_PARSE_ARGS')
  if (e instanceof b.BoardError || e instanceof Usage || parseError) {
    console.error(`signoff: ${(e as Error).message}`)
    end(e instanceof Usage || parseError ? 2 : 1)
  } else {
    console.error(e)
    end(1)
  }
})
