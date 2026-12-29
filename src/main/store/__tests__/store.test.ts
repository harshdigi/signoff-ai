// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync, readdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { backupBeforeUpgrade, openStore, resetStore, SCHEMA_VERSION } from '../index'
import schema from '../schema.sql?raw'
import { importBoard } from '../import-board'
import { UNDO_NEWEST, UNDO_V40 } from './undo'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'decision-ide-'))
// What v33 adds, dropped by tests that step a board back and let the later migrations run again.
const MAP_TRIGGERS = ['map_entities', 'map_links', 'map_properties', 'map_traces', 'map_comments'].flatMap((t) => ['ins', 'upd', 'del'].map((op) => `${t}_${op}`))
// What v36 changes (watchdog statuses, mode and prompt key): session_activity as v35 made it.
const V35_ACTIVITY = "CREATE TABLE session_activity (session_id TEXT PRIMARY KEY, status TEXT NOT NULL CHECK (status IN ('working','waiting','done','error','idle')), detail TEXT, since TEXT NOT NULL, updated_at TEXT NOT NULL, at_ms INTEGER NOT NULL);"
// What v38 adds (the monitors' firefight box) and v37 adds (signatures); stepping back past either undoes it too.
// - v38 changes monitors, so a test that drops or rebuilds monitors runs these first.
// - v40 (undo.ts) comes off first: every step back passes it. v39 and v41 remake signatures, so they run again as they are.
const UNDO_V38 = `${UNDO_V40} ALTER TABLE monitors DROP COLUMN firefight;`
const UNDO_V37 = `${UNDO_V38} DROP TABLE signatures;`
const UNDO_V36 = `${UNDO_V37} DROP TABLE session_activity; ${V35_ACTIVITY}`
// What v35 adds (live session status); stepping back past v34 undoes it (and v36) too.
const UNDO_V35 = `${UNDO_V37} DROP TABLE session_activity;`
// What v34 adds (Claude's map work); stepping back past v33 undoes it too.
const UNDO_V34 = `${UNDO_V35} DROP TABLE map_claude; DROP TABLE map_ai_runs;`
const UNDO_V33 = `${UNDO_V34} DROP TABLE product_models; DROP TABLE product_layouts; DROP TABLE map_version; ${MAP_TRIGGERS.map((t) => `DROP TRIGGER IF EXISTS ${t};`).join(' ')}`
const T = '2026-10-06T10:00:00+05:30'

const board = {
  sessions: {
    s1: { id: 's1', title: 'ABC-1 work', ticket: 'ABC-1', state: 'waiting', started_at: T, updated_at: T, archived: false,
          inbox: [{ id: 'm1', text: 'hello', by: 'board', created_at: T, delivered_at: null }] }
  },
  decisions: {
    'ABC-1/D1': { id: 'ABC-1/D1', ticket: 'ABC-1', number: 'D1', session: 's1', question: 'Q?', options: ['a', 'b'],
                  evidence: ['x.rb:1'], refs: [], status: 'answered', answer: 'a', created_at: T, updated_at: T,
                  thread: [{ who: 'you', text: 'why?', at: T }] }
  },
  reviews: {
    'R-1': { id: 'R-1', ticket: 'ABC-1', session: 's1', title: 'PR 1', status: 'accepted', created_at: T, updated_at: T,
             changes: [{ id: 'C1', file: 'a.rb', diff: '+x', verdict: 'accept', comment: null, thread: [] }] }
  },
  backlog: { 'B-1': { id: 'B-1', title: 'T', problem: 'p', evidence: [], status: 'applied', headline: 'h', created_at: T, updated_at: T } },
  runs: { 'R-1': { id: 'R-1', role: 'pm', status: 'ok', cost: 0.12, exit: 0, started_at: T } },
  company: { paused: false }
}

describe('openStore', () => {
  it('creates the schema once and reopens without re-running it', () => {
    const path = join(tmp(), 'board.db')
    const db = openStore(path)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal')
    db.close()
    const again = openStore(path)
    expect(again.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
  })

  it('upgrades a version 1 store in place and keeps its rows', () => {
    const path = join(tmp(), 'board.db')
    const v1 = new Database(path)
    v1.exec(schema)
    v1.prepare("INSERT INTO sessions (id, state, started_at, updated_at) VALUES ('s1', 'working', ?, ?)").run(T, T)
    v1.close()
    const db = openStore(path)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(db.prepare('SELECT id, mode, model FROM sessions').all()).toEqual([{ id: 's1', mode: null, model: null }])
    expect(db.prepare('SELECT COUNT(*) AS n FROM approvals').get()).toEqual({ n: 0 })
  })

  it('v21 rebuilds reviews with its files and threads, keeping rows and links', () => {
    const path = join(tmp(), 'board.db')
    const db = openStore(path)
    db.prepare("INSERT INTO sessions (id, state, started_at, updated_at) VALUES ('s1', 'working', 't', 't')").run()
    db.prepare("INSERT INTO reviews (id, ticket, session_id, title, status, created_at, updated_at) VALUES ('R-1', 'K-1', 's1', 'x', 'open', 't', 't')").run()
    db.prepare("INSERT INTO review_changes (review_id, change_id, file, diff, verdict) VALUES ('R-1', 'C1', 'a.rb', '+a', 'accept')").run()
    db.prepare("INSERT INTO review_thread (review_id, change_id, who, text, at) VALUES ('R-1', 'C1', 'you', 'ok', 't')").run()
    db.exec(UNDO_V33 + ' DROP TABLE monitor_events; DROP TABLE monitors; DROP TABLE repo_setups; ALTER TABLE sessions DROP COLUMN autonomy; ALTER TABLE decisions DROP COLUMN autonomy_item; DROP TABLE stories; ALTER TABLE tickets DROP COLUMN closed_at; DROP TABLE review_requests; ALTER TABLE sessions DROP COLUMN base_pin; ALTER TABLE reviews DROP COLUMN sensitive; ALTER TABLE reviews DROP COLUMN checks; ALTER TABLE reviews DROP COLUMN impact; ALTER TABLE sessions DROP COLUMN engine; ALTER TABLE sessions DROP COLUMN engine_ref; ALTER TABLE sessions DROP COLUMN god_mode; DROP TABLE map_comments; DROP TABLE map_traces; DROP TABLE map_properties; DROP TABLE map_links; DROP TABLE map_entities;') // added by v22 to v38, which run again (v33 and later first: v38 changes monitors)
    db.pragma('user_version = 20')
    db.close()
    const up = openStore(path)
    expect(up.prepare('SELECT (SELECT count(*) FROM reviews) r, (SELECT count(*) FROM review_changes) c, (SELECT count(*) FROM review_thread) t').get()).toEqual({ r: 1, c: 1, t: 1 })
    up.prepare("UPDATE reviews SET status = 'replaced' WHERE id = 'R-1'").run()
    expect(() => up.prepare("INSERT INTO review_changes (review_id, change_id, file, diff, verdict) VALUES ('R-9', 'C1', 'b.rb', '+b', 'pending')").run()).toThrow(/FOREIGN KEY/)
    // The search index trigger is recreated: a new review is indexed.
    up.prepare("INSERT INTO reviews (id, ticket, session_id, title, status, created_at, updated_at) VALUES ('R-2', 'K-1', 's1', 'y', 'open', 't', 't')").run()
    expect(up.prepare("SELECT count(*) n FROM memory WHERE kind = 'review'").get()).toEqual({ n: 2 })
  })

  it('rejects a state the board does not allow', () => {
    const db = openStore(join(tmp(), 'board.db'))
    expect(() => db.prepare("INSERT INTO sessions (id, state, started_at, updated_at) VALUES ('x', 'stuck', ?, ?)").run(T, T)).toThrow(/CHECK/)
  })
})

describe('v32: map suggestions (SIGNOFF-51)', () => {
  it('existing map entities become accepted with no reason; only the three statuses are stored', () => {
    const path = join(tmp(), 'board.db')
    const db = openStore(path)
    db.exec(`${UNDO_V33} ALTER TABLE map_entities DROP COLUMN status; ALTER TABLE map_entities DROP COLUMN reason`)
    db.prepare("INSERT INTO map_entities (repo, module, kind, name, file, source, created_at) VALUES ('/r', 'app', 'service', 'Otp', 'app/otp.rb', 'graph', 't')").run()
    db.pragma('user_version = 31')
    db.close()
    const up = openStore(path)
    expect(up.prepare('SELECT name, status, reason FROM map_entities').all()).toEqual([{ name: 'Otp', status: 'accepted', reason: null }])
    expect(() => up.prepare("UPDATE map_entities SET status = 'maybe'").run()).toThrow(/CHECK constraint/)
  })
})

describe('v33: the stored product model, layouts and the map version (SIGNOFF-51)', () => {
  const atV32 = (): string => {
    const path = join(tmp(), 'board.db')
    const db = openStore(path)
    db.exec(UNDO_V33)
    db.prepare("INSERT INTO map_entities (repo, module, kind, name, file, source, created_at) VALUES ('/r', 'app', 'screen', 'Home', 'a.tsx', 'claude', 't')").run()
    db.pragma('user_version = 32')
    db.close()
    return path
  }
  it('adds the tables, keeps map rows, and the map version moves on map writes', () => {
    const up = openStore(atV32())
    expect(up.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(up.prepare('SELECT name FROM map_entities').all()).toEqual([{ name: 'Home' }])
    expect([up.prepare('SELECT count(*) n FROM product_models').get(), up.prepare('SELECT count(*) n FROM product_layouts').get(), up.prepare('SELECT n FROM map_version').get()]).toEqual([{ n: 0 }, { n: 0 }, { n: 0 }])
    up.prepare("UPDATE map_entities SET about = 'Start here'").run()
    expect(up.prepare('SELECT n FROM map_version').get()).toEqual({ n: 1 })
    expect(() => up.prepare("INSERT INTO product_models (project, checkout, reader, stamp, model, built_at) VALUES ('/r', '/r', 'x', 's', '{}', 't'), ('/r', '/r', 'x', 's2', '{}', 't')").run()).toThrow(/UNIQUE/)
  })
  it('a failing step is rolled back: the board stays at v32 with nothing of v33 in it', () => {
    const path = atV32()
    const pre = new Database(path)
    pre.exec('CREATE TABLE product_layouts (x INTEGER)') // in the way of v33's own
    pre.close()
    expect(() => openStore(path)).toThrow(/already exists/)
    const after = new Database(path, { readonly: true })
    expect([after.pragma('user_version', { simple: true }), after.prepare("SELECT name FROM sqlite_master WHERE name IN ('product_models', 'map_version')").all()]).toEqual([32, []])
    after.close()
  })
  it('the map version still moves after Start fresh empties every table', () => {
    const dir = tmp()
    const db = openStore(join(dir, 'board.db'))
    resetStore(db, join(dir, 'backup.db'))
    db.prepare("INSERT INTO map_entities (repo, module, kind, name, file, source, created_at) VALUES ('/r', 'app', 'screen', 'X', 'x.tsx', 'claude', 't')").run()
    expect(db.prepare('SELECT n FROM map_version').get()).toEqual({ n: 1 })
  })
})

describe("v34: Claude's map work and its runs (SIGNOFF-51)", () => {
  const atV33 = (): string => {
    const path = join(tmp(), 'board.db')
    const db = openStore(path)
    db.exec(UNDO_V34)
    db.prepare("INSERT INTO product_layouts (project, view, layout, updated_at) VALUES ('/r', 'app', '{}', 't')").run()
    db.pragma('user_version = 33')
    db.close()
    return path
  }
  it('adds the tables and keeps what v33 stored; one row per project and part', () => {
    const up = openStore(atV33())
    expect(up.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(up.prepare('SELECT view FROM product_layouts').all()).toEqual([{ view: 'app' }])
    up.prepare("INSERT INTO map_claude (project, part, input_hash, body, written_at) VALUES ('/r', 'map:areas', 'h', '{}', 't')").run()
    expect(() => up.prepare("INSERT INTO map_claude (project, part, input_hash, body, written_at) VALUES ('/r', 'map:areas', 'h2', '{}', 't')").run()).toThrow(/UNIQUE/)
    up.prepare("INSERT INTO map_ai_runs (project, part, input_tokens, output_tokens, cost_usd, ok, at) VALUES ('/r', 'map:areas', NULL, NULL, NULL, 0, 't')").run()
    expect(up.prepare('SELECT input_tokens, ok FROM map_ai_runs').all()).toEqual([{ input_tokens: null, ok: 0 }])
  })
  it('a failing step is rolled back: the board stays at v33 with nothing of v34 in it', () => {
    const path = atV33()
    const pre = new Database(path)
    pre.exec('CREATE TABLE map_ai_runs (x INTEGER)') // in the way of v34's own
    pre.close()
    expect(() => openStore(path)).toThrow(/already exists/)
    const after = new Database(path, { readonly: true })
    expect([after.pragma('user_version', { simple: true }), after.prepare("SELECT name FROM sqlite_master WHERE name = 'map_claude'").all()]).toEqual([33, []])
    after.close()
  })
})

describe('v35: live session status from hooks', () => {
  it('adds the table on an existing v34 board; one row per session; only known statuses', () => {
    const path = join(tmp(), 'board.db')
    const db = openStore(path)
    db.exec(UNDO_V35)
    db.pragma('user_version = 34')
    db.close()
    const up = openStore(path)
    expect(up.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    up.prepare("INSERT INTO session_activity (session_id, status, detail, since, updated_at, at_ms) VALUES ('s1', 'working', 'Bash: ls', 't', 't', 1)").run()
    expect(() => up.prepare("INSERT INTO session_activity (session_id, status, since, updated_at, at_ms) VALUES ('s1', 'done', 't', 't', 2)").run()).toThrow(/UNIQUE/)
    expect(() => up.prepare("INSERT INTO session_activity (session_id, status, since, updated_at, at_ms) VALUES ('s2', 'busy', 't', 't', 2)").run()).toThrow(/CHECK constraint/)
  })
})

describe('v36: watchdog statuses, mode and prompt key', () => {
  it('keeps v35 rows, allows crashed and stuck, and adds the hook facts', () => {
    const path = join(tmp(), 'board.db')
    const db = openStore(path)
    db.exec(UNDO_V36)
    db.prepare("INSERT INTO session_activity (session_id, status, detail, since, updated_at, at_ms) VALUES ('s1', 'waiting', 'permission', 't', 't', 5)").run()
    db.pragma('user_version = 35')
    db.close()
    const up = openStore(path)
    expect(up.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(up.prepare('SELECT * FROM session_activity').all()).toEqual([{ session_id: 's1', status: 'waiting', detail: 'permission', since: 't', updated_at: 't', at_ms: 5, mode: null, mode_at_ms: null, prompt_key: null, prompt_at_ms: null }])
    up.prepare("INSERT INTO session_activity (session_id, status, since, updated_at, at_ms) VALUES ('s2', 'crashed', 't', 't', 1), ('s3', 'stuck', 't', 't', 1)").run()
    expect(() => up.prepare("INSERT INTO session_activity (session_id, status, since, updated_at, at_ms) VALUES ('s4', 'busy', 't', 't', 2)").run()).toThrow(/CHECK constraint/)
  })
})

describe('v26: monitors without a pull request', () => {
  it('keeps existing monitors and their timeline as PR monitors; a change watch needs no PR but needs a subject', () => {
    const path = join(tmp(), 'board.db')
    const db = openStore(path)
    db.prepare("INSERT INTO sessions (id, state, started_at, updated_at) VALUES ('s1', 'working', 't', 't')").run()
    db.exec(`${UNDO_V33} DROP TABLE monitor_events; DROP TABLE monitors;
      CREATE TABLE monitors (id TEXT PRIMARY KEY, session_id TEXT REFERENCES sessions(id), repo TEXT NOT NULL, pr INTEGER NOT NULL, ticket TEXT,
        stage TEXT NOT NULL, window_minutes INTEGER NOT NULL, check_minutes INTEGER NOT NULL, notify INTEGER NOT NULL DEFAULT 0, recipients TEXT,
        merge_sha TEXT, deployed_at TEXT, firefight_session TEXT REFERENCES sessions(id), note TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE monitor_events (id INTEGER PRIMARY KEY, monitor_id TEXT NOT NULL REFERENCES monitors(id), at TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
      INSERT INTO monitors (id, session_id, repo, pr, stage, window_minutes, check_minutes, created_at, updated_at) VALUES ('M-1', 's1', 'a/b', 7, 'merge', 60, 15, 't', 't');
      INSERT INTO monitor_events (monitor_id, at, kind, text) VALUES ('M-1', 't', 'started', 'Watching a/b#7');
      ALTER TABLE sessions DROP COLUMN base_pin; ALTER TABLE reviews DROP COLUMN sensitive; ALTER TABLE reviews DROP COLUMN checks; ALTER TABLE reviews DROP COLUMN impact; ALTER TABLE sessions DROP COLUMN engine; ALTER TABLE sessions DROP COLUMN engine_ref; ALTER TABLE sessions DROP COLUMN god_mode; DROP TABLE map_comments; DROP TABLE map_traces; DROP TABLE map_properties; DROP TABLE map_links; DROP TABLE map_entities;`)
    db.pragma('user_version = 25')
    db.close()
    const up = openStore(path)
    expect(up.prepare('SELECT id, kind, pr, stage FROM monitors').all()).toEqual([{ id: 'M-1', kind: 'pr', pr: 7, stage: 'merge' }])
    expect(up.prepare('SELECT monitor_id, text FROM monitor_events').all()).toEqual([{ monitor_id: 'M-1', text: 'Watching a/b#7' }])
    const add = (sql: string): unknown => up.prepare(`INSERT INTO monitors (id, session_id, kind, repo, pr, subject, stage, window_minutes, check_minutes, created_at, updated_at) VALUES ${sql}`).run()
    add("('M-2', 's1', 'change', 'a/b', NULL, 'merchant X', 'stable', 60, 15, 't', 't')")
    expect(() => add("('M-3', 's1', 'change', 'a/b', NULL, NULL, 'stable', 60, 15, 't', 't')")).toThrow(/CHECK/)
    expect(() => add("('M-4', 's1', 'pr', 'a/b', NULL, NULL, 'ci', 60, 15, 't', 't')")).toThrow(/CHECK/)
  })
})

describe('importBoard', () => {
  it('imports every collection and keeps fields with no column in backlog.extra', () => {
    const dir = tmp()
    writeFileSync(join(dir, 'board.json'), JSON.stringify(board))
    const db = openStore(join(dir, 'board.db'))
    expect(importBoard(db, join(dir, 'board.json'))).toEqual({
      sessions: 1, messages: 1, decisions: 1, decision_thread: 1, reviews: 1, review_changes: 1, backlog: 1, runs: 1, settings: 1
    })
    expect(db.prepare('SELECT options, evidence FROM decisions').get()).toEqual({ options: '["a","b"]', evidence: '["x.rb:1"]' })
    expect(JSON.parse((db.prepare('SELECT extra FROM backlog').get() as { extra: string }).extra)).toEqual({ headline: 'h' })
    expect(db.prepare('SELECT cost_usd, exit_code FROM runs').get()).toEqual({ cost_usd: 0.12, exit_code: 0 })
  })

  it('runs only into an empty store', () => {
    const dir = tmp()
    writeFileSync(join(dir, 'board.json'), JSON.stringify(board))
    const db = openStore(join(dir, 'board.db'))
    importBoard(db, join(dir, 'board.json'))
    expect(importBoard(db, join(dir, 'board.json'))).toBeNull()
  })

  it('imports nothing when one row is invalid', () => {
    const dir = tmp()
    const bad = { ...board, decisions: { ...board.decisions, 'ABC-1/D2': { ...board.decisions['ABC-1/D1'], id: 'ABC-1/D2', session: 'ghost', thread: [] } } }
    writeFileSync(join(dir, 'board.json'), JSON.stringify(bad))
    const db = openStore(join(dir, 'board.db'))
    expect(() => importBoard(db, join(dir, 'board.json'))).toThrow(/FOREIGN KEY/)
    expect(db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 })
  })
})

describe('syncBoard (switch-over catch-up)', () => {
  it('copies new rows, replaces shared ids with the prototype version, and keeps rows only the app has', async () => {
    const { syncBoard } = await import('../import-board')
    const { search } = await import('../../../shared/memory')
    const dir = tmp()
    const db = openStore(join(dir, 'board.db'))
    const first = join(dir, 'first.json')
    writeFileSync(first, JSON.stringify(board))
    importBoard(db, first)
    db.prepare("INSERT INTO sessions (id, state, via, started_at, updated_at) VALUES ('chat-1', 'working', 'chat', ?, ?)").run(T, T)
    const later = structuredClone(board) as typeof board & { decisions: Record<string, unknown>; reviews: Record<string, unknown> }
    ;(later.decisions['ABC-1/D1'] as Record<string, unknown>).answer = 'b, after all'
    ;(later.decisions['ABC-1/D1'] as Record<string, unknown>).thread = []
    later.decisions['ABC-1/D2'] = { id: 'ABC-1/D2', ticket: 'ABC-1', number: 'D2', session: 's1', question: 'Backfill invoices?', options: [], evidence: [], refs: [], status: 'open', created_at: T, updated_at: T }
    later.reviews['R-2'] = { id: 'R-2', ticket: 'ABC-1', session: 's1', title: 'Origin column', status: 'open', created_at: T, updated_at: T, changes: [{ id: 'C1', file: 'db.rb', diff: '+x', verdict: 'pending', comment: null, thread: [] }] }
    const path = join(dir, 'later.json')
    writeFileSync(path, JSON.stringify(later))
    expect(syncBoard(db, path)).toEqual({ sessions: 1, messages: 1, decisions: 2, reviews: 2 })
    expect(db.prepare('SELECT id, answer FROM decisions ORDER BY id').all()).toEqual([{ id: 'ABC-1/D1', answer: 'b, after all' }, { id: 'ABC-1/D2', answer: null }])
    expect(db.prepare('SELECT COUNT(*) AS n FROM decision_thread').get()).toEqual({ n: 0 })
    expect(db.prepare("SELECT id FROM sessions WHERE id = 'chat-1'").get()).toEqual({ id: 'chat-1' })
    expect(db.prepare("SELECT file FROM review_changes WHERE review_id = 'R-2'").all()).toEqual([{ file: 'db.rb' }])
    expect(search(db, 'backfill').map((h) => h.ref)).toEqual(['ABC-1/D2'])
    expect(search(db, 'origin').map((h) => h.ref)).toEqual(['R-2'])
    expect(syncBoard(db, path)).toEqual({ sessions: 1, messages: 1, decisions: 2, reviews: 2 }) // running it again changes nothing
    expect(db.prepare('SELECT COUNT(*) AS n FROM decisions').get()).toEqual({ n: 2 })
    expect(search(db, 'origin').length).toBe(1)
  })
})

describe('resetStore', () => {
  it('backs the store up, then empties every table (search index included) and keeps the schema', async () => {
    const { mkdtempSync } = await import('fs')
    const { tmpdir } = await import('os')
    const { join } = await import('path')
    const { touchSession, postDecision } = await import('../../../shared/board')
    const { search } = await import('../../../shared/memory')
    const dir = mkdtempSync(join(tmpdir(), 'reset-'))
    const db = openStore(join(dir, 'b.db'))
    touchSession(db, 's1', { title: 'x' })
    postDecision(db, { ticket: 'KA-1', number: 'D1', session: 's1', question: 'Which payment rail?' })
    db.prepare("INSERT INTO settings (key, value) VALUES ('app', '{}')").run()
    resetStore(db, join(dir, 'backup.db'))
    for (const t of ['sessions', 'decisions', 'settings']) expect(db.prepare(`SELECT count(*) AS n FROM ${t}`).get()).toEqual({ n: 0 })
    expect(search(db, 'payment')).toEqual([])
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    const backup = openStore(join(dir, 'backup.db'))
    expect(backup.prepare('SELECT count(*) AS n FROM decisions').get()).toEqual({ n: 1 })
  })
})

describe('copy before an upgrade', () => {
  // An existing board one version behind: what the newest migration added comes off, and the version steps back.
  const olderBoard = (dir: string): string => {
    const path = join(dir, 'board.db')
    const db = openStore(path)
    db.prepare("INSERT INTO sessions (id, state, started_at, updated_at) VALUES ('s1', 'working', 't', 't')").run()
    db.exec(UNDO_NEWEST) // the newest migration's change
    db.pragma(`user_version = ${SCHEMA_VERSION - 1}`)
    db.close()
    return path
  }
  const backups = (dir: string): string[] => readdirSync(dir).filter((f) => f.includes('.bak-')).sort()

  it('a fresh board gets no copy; an older board is copied as it was, then upgraded', () => {
    const fresh = tmp()
    openStore(join(fresh, 'board.db')).close()
    expect(backups(fresh)).toEqual([])

    const dir = tmp()
    const path = olderBoard(dir)
    openStore(path).close()
    const [copy] = backups(dir)
    expect(copy).toMatch(new RegExp(`^board\\.db\\.bak-v${SCHEMA_VERSION - 1}-\\d{8}T\\d{9}Z$`))
    const old = new Database(join(dir, copy), { readonly: true })
    expect([old.pragma('user_version', { simple: true }), old.prepare('SELECT id FROM sessions').all()]).toEqual([SCHEMA_VERSION - 1, [{ id: 's1' }]])
    old.close()
    const now = openStore(path)
    expect(now.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    now.close()
    expect(backups(dir)).toEqual([copy]) // nothing pending: no second copy
  })

  it('keeps the newest three copies and leaves other files alone', () => {
    const dir = tmp()
    const path = olderBoard(dir)
    writeFileSync(join(dir, 'board.db.bak-pre-v2-2026-10-06'), 'older backup, not ours to prune')
    const db = new Database(path)
    for (const day of ['01', '02', '03', '04']) backupBeforeUpgrade(db, path, 18, new Date(`2026-10-${day}T10:00:00.000Z`))
    db.close()
    expect(backups(dir)).toEqual(['board.db.bak-pre-v2-2026-10-06', 'board.db.bak-v18-20261002T100000000Z', 'board.db.bak-v18-20261003T100000000Z', 'board.db.bak-v18-20261004T100000000Z'])
  })
})
