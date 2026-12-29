// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../store'
import { deleteSession, setRemoved, touchSession } from '../../shared/board'
import { getSettings } from '../settings'
import { CUSTOMIZE_TITLE, openCustomizeSession, type CreateChat } from '../customize-session'

// SIGNOFF-59 step 3: one Customize Signoff session, made on first use and opened after that.
let tmp: string
let db: Store
let made: { cwd: string; o: Parameters<CreateChat>[1] }[]
const create: CreateChat = (cwd, o) => {
  const id = `s${made.length + 1}`
  made.push({ cwd, o })
  touchSession(db, id, { cwd, via: 'chat', title: o.title })
  return id
}
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'customize-'))
  db = openStore(join(tmp, 'board.db'))
  made = []
})
afterEach(() => {
  db.close()
  rmSync(tmp, { recursive: true, force: true })
})

describe('Customize Signoff session', () => {
  it('is made once, in the add-ons folder, as a Claude chat; the second call opens it', () => {
    expect(openCustomizeSession(db, '/data/addons', create)).toBe('s1')
    expect(openCustomizeSession(db, '/data/addons', create)).toBe('s1')
    expect(made).toEqual([{ cwd: '/data/addons', o: { title: CUSTOMIZE_TITLE, engine: 'claude' } }])
    expect(getSettings(db).customizeSession).toBe('s1')
  })

  it('a removed one comes back; a deleted one is made again', () => {
    openCustomizeSession(db, '/data/addons', create)
    setRemoved(db, 's1', true)
    expect(openCustomizeSession(db, '/data/addons', create)).toBe('s1')
    expect((db.prepare('SELECT archived FROM sessions WHERE id = ?').get('s1') as { archived: number }).archived).toBe(0)
    setRemoved(db, 's1', true)
    deleteSession(db, 's1')
    expect(openCustomizeSession(db, '/data/addons', create)).toBe('s2')
    expect(getSettings(db).customizeSession).toBe('s2')
    expect(made).toHaveLength(2)
  })
})
