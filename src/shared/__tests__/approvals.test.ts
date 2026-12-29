// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../../main/store'
import { answerApproval, covers, pendingApprovals, requestApproval } from '../approvals'
import { touchSession } from '../board'

let db: Store
beforeEach(() => {
  db = openStore(join(mkdtempSync(join(tmpdir(), 'approvals-')), 'board.db'))
  touchSession(db, 's1', {})
})

describe('approvals', () => {
  it('waits pending until answered, then hands Claude Code the allow JSON', () => {
    const a = requestApproval(db, 's1', 'Write', { file_path: 'a.txt', content: 'hi' }, 'tu1', () => true)
    expect(a.status).toBe('pending')
    expect(pendingApprovals(db).map((x) => x.id)).toEqual([a.id])
    const done = answerApproval(db, a.id, { allow: true })
    expect([done.status, done.scope, JSON.parse(done.result!)]).toEqual(['allowed', 'once', { behavior: 'allow', updatedInput: { file_path: 'a.txt', content: 'hi' } }])
    expect(pendingApprovals(db)).toEqual([])
  })

  it('a denial needs a reason and returns it to Claude', () => {
    const a = requestApproval(db, 's1', 'Bash', { command: 'rm -rf x' }, undefined, () => true)
    expect(() => answerApproval(db, a.id, { allow: false, message: ' ' })).toThrow('a denial needs a reason for Claude')
    expect(JSON.parse(answerApproval(db, a.id, { allow: false, message: 'archive it instead' }).result!)).toEqual({ behavior: 'deny', message: 'archive it instead' })
    expect(() => answerApproval(db, a.id, { allow: true })).toThrow(`${a.id} is already denied`)
  })

  it('"allow for this chat" covers the same tool, and for Bash only the same command', () => {
    answerApproval(db, requestApproval(db, 's1', 'Bash', { command: 'npm test' }, undefined, () => true).id, { allow: true, scope: 'chat' })
    answerApproval(db, requestApproval(db, 's1', 'Edit', { file_path: 'a' }, undefined, () => true).id, { allow: true, scope: 'chat' })
    expect(requestApproval(db, 's1', 'Bash', { command: 'npm test' }, undefined, () => true).status).toBe('allowed')
    expect(requestApproval(db, 's1', 'Bash', { command: 'npm publish' }, undefined, () => true).status).toBe('pending')
    expect(requestApproval(db, 's1', 'Edit', { file_path: 'b' }, undefined, () => true).status).toBe('allowed')
    touchSession(db, 's2', {})
    expect(requestApproval(db, 's2', 'Edit', { file_path: 'b' }, undefined, () => true).status).toBe('pending')
  })

  it('"allow for this chat" on a file tool stays in the session folder; outside it, only that same path', () => {
    touchSession(db, 's1', { cwd: '/work/api' })
    const allow = (tool: string, input: Record<string, unknown>): void => void answerApproval(db, requestApproval(db, 's1', tool, input, undefined, () => true).id, { allow: true, scope: 'chat' })
    const status = (tool: string, input: Record<string, unknown>): string => requestApproval(db, 's1', tool, input, undefined, () => true).status
    allow('Write', { file_path: '/work/api/app/a.rb', content: 'x' })
    expect(status('Write', { file_path: '/work/api/app/b.rb', content: 'y' })).toBe('allowed')
    expect(status('Write', { file_path: 'lib/c.rb', content: 'y' })).toBe('allowed')
    expect(status('Write', { file_path: '/Users/me/.zshrc', content: 'y' })).toBe('pending')
    expect(status('Write', { file_path: '/work/api/../../Users/me/.zshrc', content: 'y' })).toBe('pending')
    expect(status('Write', { file_path: '/work/api-other/a.rb', content: 'y' })).toBe('pending')
    // Allowed outside the folder: that file again, nothing else, and not the folder either.
    allow('Read', { file_path: '/etc/hosts' })
    expect(status('Read', { file_path: '/etc/hosts' })).toBe('allowed')
    expect(status('Read', { file_path: '/etc/passwd' })).toBe('pending')
    expect(status('Read', { file_path: '/work/api/README.md' })).toBe('pending')
    // A search without a path works in the session folder.
    allow('Grep', { pattern: 'TODO' })
    expect(status('Grep', { pattern: 'FIXME', path: '/work/api/app' })).toBe('allowed')
    expect(status('Grep', { pattern: 'key', path: '/Users/me' })).toBe('pending')
  })

  it('"allow for this chat" on WebFetch covers that site only; other tools as a whole', () => {
    const fetched = { tool_name: 'WebFetch', input: JSON.stringify({ url: 'https://docs.example.com/a', prompt: 'p' }) }
    expect(covers(fetched, 'WebFetch', { url: 'https://docs.example.com/b?x=1' }, null)).toBe(true)
    expect(covers(fetched, 'WebFetch', { url: 'https://evil.example.net/?d=secret' }, null)).toBe(false)
    expect(covers(fetched, 'WebFetch', { url: 'not a url' }, null)).toBe(false)
    expect(covers(fetched, 'WebSearch', { query: 'x' }, null)).toBe(false)
    expect(covers({ tool_name: 'WebSearch', input: JSON.stringify({ query: 'a' }) }, 'WebSearch', { query: 'b' }, null)).toBe(true)
    // A session with no folder recorded: a relative path counts as inside, an absolute one never does.
    const edited = { tool_name: 'Edit', input: JSON.stringify({ file_path: 'a' }) }
    expect(covers(edited, 'Edit', { file_path: 'b' }, null)).toBe(true)
    expect(covers(edited, 'Edit', { file_path: '../b' }, null)).toBe(false)
    expect(covers(edited, 'Edit', { file_path: '/abs/b' }, null)).toBe(false)
  })

  it('AskUserQuestion answers travel back as updatedInput', () => {
    const a = requestApproval(db, 's1', 'AskUserQuestion', { questions: [{ question: 'Which?' }] }, undefined, () => true)
    const updatedInput = { questions: [{ question: 'Which?' }], answers: { 'Which?': 'A' } }
    expect(JSON.parse(answerApproval(db, a.id, { allow: true, updatedInput }).result!)).toEqual({ behavior: 'allow', updatedInput })
  })
})
