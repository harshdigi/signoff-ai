// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { openStore } from '../store'
import { BUILT_IN, deleteWorkflow, getWorkflow, listWorkflows, readsOnly, saveWorkflow, stagesOf, teamLine } from '../workflows'

const store = () => openStore(join(mkdtempSync(join(tmpdir(), 'wf-')), 'b.db'))

describe('workflows', () => {
  it('lists the built-in team setups, then yours; saving again replaces, delete removes', () => {
    const db = store()
    expect(listWorkflows(db).map((w) => w.id)).toEqual(['solo', 'implement-review', 'parallel', 'feature', 'bug-fix', 'review-comments', 'refactor', 'investigation'])
    const w = { id: 'api-team', name: ' API team ', description: 'two builders', team: [{ role: 'implementer', count: 2, does: 'builds' }] }
    expect(saveWorkflow(db, w)).toEqual({ ...w, name: 'API team', goodFor: [], notFor: [], builtIn: false })
    saveWorkflow(db, { ...w, description: 'changed' })
    expect(listWorkflows(db).map((x) => [x.id, x.description]).slice(BUILT_IN.length)).toEqual([['api-team', 'changed']])
    expect(getWorkflow(db, 'api-team').name).toBe('API team')
    deleteWorkflow(db, 'api-team')
    expect(() => getWorkflow(db, 'api-team')).toThrow('no workflow api-team')
  })

  it('refuses to change built-in ones and bad shapes', () => {
    const db = store()
    expect(() => saveWorkflow(db, { id: 'solo', name: 'x', description: '', team: [] })).toThrow('solo is built in; save it under another name')
    expect(() => deleteWorkflow(db, 'parallel')).toThrow('parallel is built in and cannot be deleted')
    expect(() => saveWorkflow(db, { id: 'Bad Id', name: 'x', description: '', team: [] })).toThrow('a workflow id is 2-41 lowercase letters, digits or dashes')
    expect(() => saveWorkflow(db, { id: 'ok', name: 'x', description: '', team: [{ role: 'r', count: 0, does: 'd' }] })).toThrow('r: count is 1-10, or empty for "the parent proposes"')
  })

  it('keeps when to use a setup, trimmed; setups saved before that existed get empty lists', () => {
    const db = store()
    const w = { id: 'api-team', name: 'API team', description: '', team: [{ role: 'implementer', count: 2, does: 'builds' }], goodFor: [' Two services ', ''], notFor: ['Small fixes'] }
    expect(saveWorkflow(db, w)).toMatchObject({ goodFor: ['Two services'], notFor: ['Small fixes'] })
    db.prepare("UPDATE settings SET value = ? WHERE key = 'workflows'").run(JSON.stringify([{ id: 'old', name: 'Old', description: '', team: [], builtIn: false }]))
    expect(getWorkflow(db, 'old')).toEqual({ id: 'old', name: 'Old', description: '', team: [], goodFor: [], notFor: [], builtIn: false })
    expect(listWorkflows(db).slice(0, BUILT_IN.length).every((x) => x.goodFor.length > 0 && x.notFor.length > 0)).toBe(true)
  })

  it('describes a team in one line', () => {
    const db = store()
    expect(listWorkflows(db).map(teamLine)).toEqual([
      'one session', '1 implementer + 1 reviewer', 'N implementers + 1 reviewer',
      'N implementers + 1 reviewer + 1 verifier', '1 implementer + 1 reviewer + 1 verifier', '1 implementer + 1 reviewer', 'N implementers + 1 reviewer + 1 verifier', 'N investigators + 1 reviewer'
    ])
  })

  it('reads only: the flag when set; setups saved before it treat only "reviewer" as reads only (SIGNOFF-40-TEAMS/D1)', () => {
    expect([readsOnly({ role: 'reviewer' }), readsOnly({ role: 'investigator' }), readsOnly({ role: 'investigator', readsOnly: true }), readsOnly({ role: 'reviewer', readsOnly: false })]).toEqual([true, false, true, false])
    expect(getWorkflow(openStore(join(mkdtempSync(join(tmpdir(), 'wf-')), 'b.db')), 'parallel').team.map(readsOnly)).toEqual([false, true])
    const db = openStore(join(mkdtempSync(join(tmpdir(), 'wf-')), 'b.db'))
    expect(() => saveWorkflow(db, { id: 'x1', name: 'X', description: '', team: [{ role: 'a', count: 1, does: 'b', readsOnly: 'yes' as unknown as boolean }] })).toThrow('a: readsOnly is true or false')
  })

  // SIGNOFF-62, step 3: a setup with stages is a factory.
  it('the three older built-ins are exactly as they were: same roles, same words, no stages', () => {
    expect(BUILT_IN.slice(0, 3)).toEqual([
      {
        id: 'solo', name: 'Solo', description: 'One session does the whole task.', team: [], builtIn: true,
        goodFor: ['Small fixes and one-file changes', 'Questions about the code, investigations, exploring', 'Anything you would finish in about an hour'],
        notFor: ['Risky changes you want a second pair of eyes on: use Implement + review']
      },
      {
        id: 'implement-review', name: 'Implement + review', builtIn: true,
        description: 'One session builds, another reads every change and reports problems before you see it.',
        team: [
          { role: 'implementer', count: 1, does: 'Builds the change on its own branch and worktree.' },
          { role: 'reviewer', count: 1, does: 'Reads each diff from the implementers and sends its findings to them to fix. Never edits code.', readsOnly: true }
        ],
        goodFor: ['One feature where mistakes are costly: payments, auth, data migrations, money movement', 'Changes you want checked before you spend time reviewing them'],
        notFor: ['Quick fixes: three sessions cost more than the check is worth', 'Folders that are not git repos: implementers need worktrees']
      },
      {
        id: 'parallel', name: 'Parallel build', builtIn: true,
        description: 'The parent splits the task into independent pieces; each piece gets its own implementer, one reviewer checks all.',
        team: [
          { role: 'implementer', count: null, does: 'Builds one piece on its own branch and worktree.' },
          { role: 'reviewer', count: 1, does: 'Reads each diff from the implementers and sends its findings to them to fix. Never edits code.', readsOnly: true }
        ],
        goodFor: ['Tasks with independent parts: an API, its frontend page and the specs', 'One change repeated across several services or modules', 'Large tickets where waiting on one session is the bottleneck'],
        notFor: ['Parts that edit the same files: the merges conflict', 'Tasks whose design is not settled yet: settle it in a Solo session first', 'Folders that are not git repos: implementers need worktrees']
      }
    ])
  })

  it('the five factories: their stages, who builds and who checks, and when to use each', () => {
    const f = (id: string): { stages: string[]; team: string[] } => {
      const w = BUILT_IN.find((x) => x.id === id)!
      return { stages: stagesOf(w)!.map((s) => (s.role ? `${s.kind}:${s.role}` : s.kind)), team: w.team.map((r) => `${r.count ?? 'N'} ${r.role}${readsOnly(r) ? ' reads' : ''}`) }
    }
    expect(f('feature')).toEqual({ stages: ['requirement', 'build:implementer', 'gate', 'review:reviewer', 'verify:verifier', 'result'], team: ['N implementer', '1 reviewer reads', '1 verifier reads'] })
    expect(f('bug-fix')).toEqual({ stages: ['requirement', 'build:implementer', 'gate', 'review:reviewer', 'verify:verifier', 'result'], team: ['1 implementer', '1 reviewer reads', '1 verifier reads'] })
    expect(f('review-comments')).toEqual({ stages: ['requirement', 'build:implementer', 'gate', 'review:reviewer', 'result'], team: ['1 implementer', '1 reviewer reads'] })
    expect(f('refactor')).toEqual({ stages: ['requirement', 'build:implementer', 'gate', 'review:reviewer', 'verify:verifier', 'result'], team: ['N implementer', '1 reviewer reads', '1 verifier reads'] })
    expect(f('investigation')).toEqual({ stages: ['requirement', 'build:investigator', 'verify:reviewer', 'result'], team: ['N investigator reads', '1 reviewer reads'] })
    for (const w of BUILT_IN.slice(3)) expect([w.id, w.builtIn, w.goodFor.length > 0, w.notFor.length > 0, w.description.length > 40]).toEqual([w.id, true, true, true, true])
    // What the brief asks each setup to say about itself.
    expect(getWorkflow(store(), 'bug-fix').description).toContain('a criterion that the failing case is reproduced by a test before the fix')
    expect(stagesOf(getWorkflow(store(), 'bug-fix'))![0].note).toBe('One criterion must say: the failing case is reproduced by a test before the fix.')
    expect(getWorkflow(store(), 'refactor').description).toContain('The gate must cover the code being moved')
    expect(getWorkflow(store(), 'review-comments').description).toContain('The requirement is the list of comments to address')
    expect(getWorkflow(store(), 'feature').team.find((r) => r.role === 'verifier')!.does).toContain('signoff test set')
  })

  it('your own setup can have stages; they are checked on save, and an empty list is no stages', () => {
    const db = store()
    const team = [{ role: 'implementer', count: 1, does: 'builds' }, { role: 'checker', count: 1, does: 'checks', readsOnly: true }]
    const stages = [{ id: 'requirement', kind: 'requirement' as const }, { id: 'build', kind: 'build' as const, role: 'implementer' }, { id: 'verify', kind: 'verify' as const, role: 'checker' }, { id: 'result', kind: 'result' as const }]
    expect(saveWorkflow(db, { id: 'mine', name: 'Mine', description: '', team, stages }).stages).toEqual(stages)
    expect(stagesOf(getWorkflow(db, 'mine'))).toEqual(stages)
    expect(() => saveWorkflow(db, { id: 'bad', name: 'Bad', description: '', team, stages: [{ id: 'verify', kind: 'verify', role: 'implementer' }] })).toThrow('stage verify: implementer must read only to verify')
    expect(() => saveWorkflow(db, { id: 'bad', name: 'Bad', description: '', team, stages: [{ id: 'build', kind: 'build', role: 'implementer' }, { id: 'verify', kind: 'verify', role: 'implementer' }] })).toThrow('stage verify: implementer builds, so it cannot verify its own work')
    const plain = saveWorkflow(db, { id: 'plain', name: 'Plain', description: '', team, stages: [] })
    expect(['stages' in plain, stagesOf(plain)]).toEqual([false, null])
  })
})
