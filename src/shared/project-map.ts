// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from './path'
import { existsSync, readFileSync } from 'fs'
import { BoardError, now } from './board'
import type { Neighbourhood } from './graph'
import type { Store } from '../main/store'

// Project map (SIGNOFF-51, God mode beta): what sessions learned about a repo, kept per repo.
// - Entities come from the code graph (source graph, always verified) or from Claude (signoff map add).
// - Claude's entity is verified only when its file has its name near the given line; else it is inferred.
// - Traces are always inferred: nobody ran them.
// - Editing a property never writes code: it records the requested value until Claude sets the property again.
export const KINDS = ['endpoint', 'service', 'table', 'job', 'client', 'screen', 'other'] as const
export type Kind = (typeof KINDS)[number]
export type Source = 'graph' | 'claude'
// suggested: Claude's candidate ("where else could this fit?"), until the user accepts or dismisses it. Dismissed: hidden.
export const STATUSES = ['accepted', 'suggested', 'dismissed'] as const
export type Status = (typeof STATUSES)[number]

export type MapEntity = {
  id: number; repo: string; module: string; kind: Kind; name: string; file: string; line: number | null; about: string | null
  source: Source; verified: boolean; session_id: string | null; created_at: string; status: Status; reason: string | null
}
export type MapLink = { id: number; from_id: number; to_id: number; label: string; source: Source; session_id: string | null; created_at: string }
export type MapProperty = {
  id: number; entity_id: number; key: string; label: string; value: string; options: string[]; bind: string | null
  session_id: string | null; updated_at: string; pending: string | null
}
export type TraceStep = { entity: number; label: string }
export type MapTrace = { id: number; repo: string; title: string; steps: TraceStep[]; session_id: string | null; created_at: string }
export type MapComment = { id: number; entity_id: number; author: string; text: string; parent_id: number | null; resolved: boolean; created_at: string }
export type ProjectMap = { repo: string; entities: MapEntity[]; links: MapLink[]; properties: MapProperty[]; traces: MapTrace[]; comments: MapComment[] }

const need = (cond: unknown, msg: string): void => {
  if (!cond) throw new BoardError(msg)
}

// The map's repo for a checkout: the main checkout's folder, from git's common dir (".../repo/.git"), so every
// worktree of a repo adds to one map. top: the checkout itself, where its files are read.
export const repoKey = (top: string, commonDir: string): string => (/\/\.git\/?$/.test(commonDir) ? commonDir.replace(/\/\.git\/?$/, '') : top)

// Which repo a session's map shows. A session folder that is a repo maps only that repo. A folder of checkouts
// (e.g. ~/Documents/Project) holds repos and many worktrees of them; worktrees share their repo's map, so the offer is one
// choice per project (its main checkout), most changed first. top: the checkout the map reads in that project: one whose
// folder names the session's ticket (ss-9883-pr1 for ABC-9883), else the one the session changed most, else the main one.
// changed: files the session changed in the project; checkouts: how many of its checkouts were found.
export type RepoChoice = { top: string; project: string; changed: number; checkouts: number; ticketMatch: boolean }
export type Checkout = { top: string; project: string }
export function namesTicket(folder: string, ticket: string | null): boolean {
  const key = ticket?.match(/\d{3,}/)?.[0]
  return !!key && new RegExp(`(^|\\D)${key}(\\D|$)`).test(folder.split('/').pop() ?? '')
}
export function repoChoices(own: Checkout | null, changedIn: Map<string, number>, found: Checkout[], ticket: string | null): RepoChoice[] {
  const one = (c: Checkout[], project: string): RepoChoice => {
    const changedOf = (x: Checkout): number => changedIn.get(x.top) ?? 0
    const ranked = [...c].sort((a, b) => Number(namesTicket(b.top, ticket)) - Number(namesTicket(a.top, ticket)) || changedOf(b) - changedOf(a)
      || Number(b.top === project) - Number(a.top === project) || a.top.localeCompare(b.top))
    return { top: ranked[0].top, project, changed: c.reduce((n, x) => n + changedOf(x), 0), checkouts: c.length, ticketMatch: namesTicket(ranked[0].top, ticket) }
  }
  if (own) return [one([own], own.project)]
  const byProject = new Map<string, Checkout[]>()
  for (const c of found) if (!(byProject.get(c.project) ?? []).some((x) => x.top === c.top)) byProject.set(c.project, [...(byProject.get(c.project) ?? []), c])
  return [...byProject].map(([project, c]) => one(c, project))
    .sort((a, b) => b.changed - a.changed || Number(b.ticketMatch) - Number(a.ticketMatch) || a.project.localeCompare(b.project))
}
// The project picked in the tab (by its project or checkout path) when on offer; else the session's own repo; else the
// project it changed most or whose checkout names its ticket. null: nothing to go on, so the tab asks.
export function chosenRepo(choices: RepoChoice[], own: string | null, wanted: string | null): string | null {
  const picked = wanted ? choices.find((c) => c.top === wanted || c.project === wanted) : undefined
  if (picked) return picked.top
  return own ?? choices.find((c) => c.changed > 0 || c.ticketMatch)?.top ?? null
}

// Module rule: the file's first two folders ("app/services/otp/x.rb" -> "app/services", "src/main/x.ts" -> "src/main").
// A file in a top-level folder -> that folder; a file at the repo root -> ".".
export function moduleOf(file: string): string {
  const dirs = file.split('/').slice(0, -1)
  return dirs.length ? dirs.slice(0, 2).join('/') : '.'
}

// A kind guessed from the path, for entities read from the code graph. Claude sets the kind itself with map add.
const KIND_BY_PATH: [RegExp, Kind][] = [
  [/(^|\/)(controllers|routes|api|endpoints)\//, 'endpoint'],
  [/(^|\/)(jobs|workers|sidekiq)\//, 'job'],
  [/(^|\/)(models|migrate|schema)(\/|\.rb$)|(^|\/)db\//, 'table'],
  [/(^|\/)(clients|adapters|gateways|integrations)\//, 'client'],
  [/(^|\/)(views|components|pages|screens|renderer)\/|\.(tsx|jsx|erb|vue)$/, 'screen'],
  [/(^|\/)(services|interactors|operations|use_cases)\//, 'service']
]
export const kindOf = (file: string): Kind => KIND_BY_PATH.find(([re]) => re.test(file))?.[1] ?? 'other'

// Files that count as code for coverage ("not mapped yet").
const CODE = /\.(rb|rake|py|js|jsx|mjs|cjs|ts|tsx|go|java|kt|swift|rs|php|cs|ex|exs|scala|sql|vue|erb)$/
export const isCode = (file: string): boolean => CODE.test(file)

// Areas: modules of the repo's code files, with how many files each has, most files first.
export function areasOf(files: string[]): { module: string; files: number }[] {
  const by = new Map<string, number>()
  for (const f of files) if (isCode(f)) by.set(moduleOf(f), (by.get(moduleOf(f)) ?? 0) + 1)
  return [...by].map(([module, n]) => ({ module, files: n })).sort((a, b) => b.files - a.files || a.module.localeCompare(b.module))
}

// Verified: the file exists under top and its name (or the part after the last . # ::) is within NEAR lines of line.
export const NEAR = 5
export function foundAt(top: string, file: string, line: number, name: string): boolean {
  const path = join(top, file)
  if (!existsSync(path)) return false
  const lines = readFileSync(path, 'utf8').split('\n').slice(Math.max(0, line - 1 - NEAR), line + NEAR)
  const short = name.split(/::|[.#]/).filter(Boolean).pop() ?? name
  return lines.some((l) => l.includes(name) || l.includes(short))
}

type Row = Record<string, unknown>
const entity = (r: Row): MapEntity => ({ ...(r as MapEntity), verified: !!r.verified })
const property = (r: Row): MapProperty => ({ ...(r as MapProperty), options: JSON.parse(r.options as string) as string[] })
const trace = (r: Row): MapTrace => ({ ...(r as MapTrace), steps: JSON.parse(r.steps as string) as TraceStep[] })
const comment = (r: Row): MapComment => ({ ...(r as MapComment), resolved: !!r.resolved })

export const getEntity = (db: Store, id: number): MapEntity | null => {
  const r = db.prepare('SELECT * FROM map_entities WHERE id = ?').get(id) as Row | undefined
  return r ? entity(r) : null
}

// Adds an entity, or (same repo, name and file) updates it. The session that first added it stays.
// - From the graph: an existing entity is left as it is (Claude's kind and notes win over the path guess).
// - From Claude: kind, line and notes are replaced; verified is this check's result unless the graph already read it.
// - suggested (with a reason): a new entity starts suggested; an existing one becomes suggested again with the new
//   reason unless it is already accepted. Without it, an existing entity keeps its status.
export function upsertEntity(db: Store, e: { repo: string; module?: string; kind: Kind; name: string; file: string; line?: number | null; about?: string | null; source: Source; verified: boolean; session: string | null; suggested?: { reason: string } }): MapEntity {
  need(KINDS.includes(e.kind), `kind is one of ${KINDS.join(', ')}`)
  if (e.suggested) need(e.suggested.reason.trim(), 'a suggestion needs a reason')
  need(e.name.trim(), 'an entity needs a name')
  need(e.file.trim(), 'an entity needs a file')
  const name = e.name.trim()
  const file = e.file.replace(/^\.\//, '')
  const module = e.module?.trim() || moduleOf(file)
  const old = db.prepare('SELECT * FROM map_entities WHERE repo = ? AND name = ? AND file = ?').get(e.repo, name, file) as Row | undefined
  if (!old) {
    const r = db.prepare('INSERT INTO map_entities (repo, module, kind, name, file, line, about, source, verified, session_id, created_at, status, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(e.repo, module, e.kind, name, file, e.line ?? null, e.about?.trim() || null, e.source, e.verified ? 1 : 0, e.session, now(), e.suggested ? 'suggested' : 'accepted', e.suggested?.reason.trim() ?? null)
    return getEntity(db, Number(r.lastInsertRowid))!
  }
  if (e.suggested && old.status !== 'accepted') db.prepare("UPDATE map_entities SET status = 'suggested', reason = ? WHERE id = ?").run(e.suggested.reason.trim(), old.id)
  if (e.source === 'claude') {
    const verified = old.source === 'graph' ? 1 : e.verified ? 1 : 0
    db.prepare('UPDATE map_entities SET module = ?, kind = ?, line = ?, about = COALESCE(?, about), verified = ? WHERE id = ?')
      .run(e.module?.trim() || old.module, e.kind, e.line ?? old.line, e.about?.trim() || null, verified, old.id)
  }
  return getEntity(db, old.id as number)!
}

// The user accepts or dismisses a suggestion (or takes either back).
export function setStatus(db: Store, id: number, status: Status): MapEntity {
  need(STATUSES.includes(status), `status is one of ${STATUSES.join(', ')}`)
  need(getEntity(db, id), `no map entity #${id}`)
  db.prepare('UPDATE map_entities SET status = ? WHERE id = ?').run(status, id)
  return getEntity(db, id)!
}

const sizeOf = (db: Store, repo: string): { e: number; l: number } =>
  db.prepare('SELECT (SELECT COUNT(*) FROM map_entities WHERE repo = @repo) AS e, (SELECT COUNT(*) FROM map_links WHERE from_id IN (SELECT id FROM map_entities WHERE repo = @repo)) AS l').get({ repo }) as { e: number; l: number }

// The graph's part of the map for one session: each file in the neighbourhood is an entity (named after the file,
// kind from its path), each pair of files that reference each other a link. All verified, tagged with the session.
// What is already on the map stays as it was. Returns how many entities and links were new.
export function growFromGraph(db: Store, repo: string, session: string | null, hood: Neighbourhood): { entities: number; links: number } {
  const before = sizeOf(db, repo)
  db.transaction(() => {
    const idOf = new Map<string, number>()
    for (const file of [...hood.changed, ...hood.neighbours]) {
      idOf.set(file, upsertEntity(db, { repo, kind: kindOf(file), name: file.split('/').pop()!, file, source: 'graph', verified: true, session }).id)
    }
    for (const l of hood.links) addLink(db, { from: idOf.get(l.from)!, to: idOf.get(l.to)!, label: l.label, source: 'graph', session })
  })()
  const after = sizeOf(db, repo)
  return { entities: after.e - before.e, links: after.l - before.l }
}

// An entity by its id or its exact name, within one repo. A name two entities share must be given by id.
export function findEntity(db: Store, repo: string, ref: string): MapEntity {
  const t = ref.trim()
  if (/^\d+$/.test(t)) {
    const byId = db.prepare('SELECT * FROM map_entities WHERE id = ? AND repo = ?').get(Number(t), repo) as Row | undefined
    need(byId, `no map entity #${t} in this repo`)
    return entity(byId!)
  }
  const rows = (db.prepare('SELECT * FROM map_entities WHERE repo = ? AND name = ? ORDER BY id').all(repo, t) as Row[]).map(entity)
  need(rows.length, `no map entity named ${t} in this repo (signoff map show lists them)`)
  need(rows.length === 1, `${rows.length} entities are named ${t}; use the id: ${rows.map((r) => `#${r.id} ${r.file}`).join(', ')}`)
  return rows[0]
}

export function addLink(db: Store, l: { from: number; to: number; label: string; source: Source; session: string | null }): MapLink {
  need(l.from !== l.to, 'a link joins two different entities')
  db.prepare('INSERT INTO map_links (from_id, to_id, label, source, session_id, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(from_id, to_id, label) DO NOTHING')
    .run(l.from, l.to, l.label.trim(), l.source, l.session, now())
  return db.prepare('SELECT * FROM map_links WHERE from_id = ? AND to_id = ? AND label = ?').get(l.from, l.to, l.label.trim()) as MapLink
}

// Claude sets a property (new or changed). Setting it clears a change the user requested.
export function setProperty(db: Store, p: { entity: number; key: string; label: string; value: string; options?: string[]; bind?: string | null; session: string | null }): MapProperty {
  need(/^[\w.-]+$/.test(p.key), '--key is letters, digits, _ . or -')
  need(p.label.trim(), 'a property needs a label')
  const options = (p.options ?? []).map((o) => o.trim()).filter(Boolean)
  need(!options.length || options.includes(p.value), `the value ${p.value} is not one of the options ${options.join(', ')}`)
  if (p.bind) need(/^[\w./-]+:\d+$/.test(p.bind), '--bind is file:line')
  db.prepare(`INSERT INTO map_properties (entity_id, key, label, value, options, bind, session_id, updated_at, pending) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
    ON CONFLICT(entity_id, key) DO UPDATE SET label = excluded.label, value = excluded.value, options = excluded.options, bind = excluded.bind,
    session_id = excluded.session_id, updated_at = excluded.updated_at, pending = NULL`)
    .run(p.entity, p.key, p.label.trim(), p.value, JSON.stringify(options), p.bind ?? null, p.session, now())
  return property(db.prepare('SELECT * FROM map_properties WHERE entity_id = ? AND key = ?').get(p.entity, p.key) as Row)
}

// The user asked for a new value: recorded as pending; the code is changed by Claude, never here.
export function requestChange(db: Store, id: number, value: string): MapProperty {
  const r = db.prepare('SELECT * FROM map_properties WHERE id = ?').get(id) as Row | undefined
  need(r, `no property ${id}`)
  const p = property(r!)
  need(!p.options.length || p.options.includes(value), `the value ${value} is not one of the options ${p.options.join(', ')}`)
  need(value !== p.value, `${p.label} is already ${value}`)
  db.prepare('UPDATE map_properties SET pending = ? WHERE id = ?').run(value, id)
  return property(db.prepare('SELECT * FROM map_properties WHERE id = ?').get(id) as Row)
}

export function addTrace(db: Store, t: { repo: string; title: string; steps: TraceStep[]; session: string | null }): MapTrace {
  need(t.title.trim(), 'a trace needs a title')
  need(t.steps.length >= 2, 'a trace needs at least two steps')
  const r = db.prepare('INSERT INTO map_traces (repo, title, steps, session_id, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(t.repo, t.title.trim(), JSON.stringify(t.steps), t.session, now())
  return trace(db.prepare('SELECT * FROM map_traces WHERE id = ?').get(Number(r.lastInsertRowid)) as Row)
}

// Comments on an entity: threads (a reply has a parent), resolved as a whole thread.
export function addComment(db: Store, c: { entity: number; author: string; text: string; parent?: number | null }): MapComment {
  need(c.text.trim(), 'a comment needs text')
  need(getEntity(db, c.entity), `no map entity #${c.entity}`)
  if (c.parent) need(db.prepare('SELECT 1 FROM map_comments WHERE id = ? AND entity_id = ? AND parent_id IS NULL').get(c.parent, c.entity), `no thread ${c.parent} on this entity`)
  const r = db.prepare('INSERT INTO map_comments (entity_id, author, text, parent_id, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(c.entity, c.author, c.text.trim(), c.parent ?? null, now())
  return comment(db.prepare('SELECT * FROM map_comments WHERE id = ?').get(Number(r.lastInsertRowid)) as Row)
}

export function resolveThread(db: Store, id: number, resolved: boolean): void {
  need(db.prepare('SELECT 1 FROM map_comments WHERE id = ? AND parent_id IS NULL').get(id), `no thread ${id}`)
  db.prepare('UPDATE map_comments SET resolved = ? WHERE id = ? OR parent_id = ?').run(resolved ? 1 : 0, id, id)
}

// Dismissed entities are left out, with their links, properties and comments.
export function readMap(db: Store, repo: string): ProjectMap {
  const entities = (db.prepare("SELECT * FROM map_entities WHERE repo = ? AND status != 'dismissed' ORDER BY module, id").all(repo) as Row[]).map(entity)
  const ids = `SELECT id FROM map_entities WHERE repo = @repo AND status != 'dismissed'`
  return {
    repo, entities,
    links: db.prepare(`SELECT * FROM map_links WHERE from_id IN (${ids}) AND to_id IN (${ids}) ORDER BY id`).all({ repo }) as MapLink[],
    properties: (db.prepare(`SELECT * FROM map_properties WHERE entity_id IN (${ids}) ORDER BY entity_id, id`).all({ repo }) as Row[]).map(property),
    traces: (db.prepare('SELECT * FROM map_traces WHERE repo = ? ORDER BY id').all(repo) as Row[]).map(trace),
    comments: (db.prepare(`SELECT * FROM map_comments WHERE entity_id IN (${ids}) ORDER BY id`).all({ repo }) as Row[]).map(comment)
  }
}

// signoff map show: the map in a few lines per module, so a new session can build on it. Suggestions are listed last.
export function mapLines(m: ProjectMap): string[] {
  if (!m.entities.length) return [`No map for ${m.repo} yet.`]
  const name = new Map(m.entities.map((e) => [e.id, e.name]))
  const accepted = m.entities.filter((e) => e.status === 'accepted')
  const suggested = m.entities.filter((e) => e.status === 'suggested')
  const out = [`Project map of ${m.repo}: ${accepted.length} entities, ${m.links.length} links (inferred = not checked in code)`]
  let mod = ''
  for (const e of accepted) {
    if (e.module !== mod) out.push(`${(mod = e.module)}/`)
    out.push(`  #${e.id} ${e.kind} ${e.name}  ${e.file}${e.line ? `:${e.line}` : ''}${e.verified ? '' : '  [inferred]'}${e.about ? `  ${e.about}` : ''}`)
    for (const l of m.links.filter((x) => x.from_id === e.id)) out.push(`      -> ${name.get(l.to_id)}${l.label ? ` (${l.label})` : ''}`)
    for (const p of m.properties.filter((x) => x.entity_id === e.id)) out.push(`      ${p.key} = ${p.value}${p.bind ? ` @ ${p.bind}` : ''}${p.pending !== null ? `  [user asked: ${p.pending}]` : ''}`)
  }
  for (const t of m.traces) out.push(`trace ${t.title} [inferred]: ${t.steps.map((s) => `${name.get(s.entity)} :: ${s.label}`).join('  >  ')}`)
  if (suggested.length) out.push(`Suggested, waiting for the user to accept or dismiss (${suggested.length}):`)
  for (const e of suggested) out.push(`  #${e.id} ${e.kind} ${e.name}  ${e.file}${e.line ? `:${e.line}` : ''}${e.verified ? '' : '  [inferred]'}  why: ${e.reason}`)
  return out
}

// God mode per session (sessions.god_mode): its own choice, else on whenever the beta is on in Settings.
// With the beta off, it is off for every session.
export function getGodMode(db: Store, session: string, beta: boolean): boolean {
  const r = db.prepare('SELECT god_mode FROM sessions WHERE id = ?').get(session) as { god_mode: number | null } | undefined
  need(r, `no session ${session}`)
  return beta && (r!.god_mode === null ? true : r!.god_mode === 1)
}

export function setGodMode(db: Store, session: string, on: boolean): void {
  need(db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(session), `no session ${session}`)
  db.prepare('UPDATE sessions SET god_mode = ? WHERE id = ?').run(on ? 1 : 0, session)
}

export const GOD_MODE_BRIEF = 'God mode (beta) is on for this session: keep the project map current with signoff map (see "God mode beta" in your rules). Start with signoff map show.'
export const GOD_MODE_OFF = 'God mode (beta) is off for this session: do not use signoff map.'
