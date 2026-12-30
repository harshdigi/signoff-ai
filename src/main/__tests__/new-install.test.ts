// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { describe, expect, it } from 'vitest'
import { allows, ITEMS } from '../../shared/autonomy'
import { getSettings, saveSettings, startAsNewInstall } from '../settings'
import { openStore } from '../store'
import { folderFor } from './any-system'

describe('what a new install starts with', () => {
  it('works on its own in Auto mode, and asks only before a push or a pull request', () => {
    const db = openStore(join(folderFor('new-'), 'board.db'))
    startAsNewInstall(db)
    const s = getSettings(db)
    expect([s.autonomy.mode, s.defaultMode, s.discuss, s.askTicket]).toEqual(['fullAskPush', 'auto', false, false])
    expect(ITEMS.filter((i) => !allows(s.autonomy, i))).toEqual(['ship.push', 'ship.pr'])
  })

  it('leaves settings that were saved before as they are', () => {
    const db = openStore(join(folderFor('new-'), 'board.db'))
    const kept = saveSettings(db, { handoffAt: 60 })
    startAsNewInstall(db)
    expect(getSettings(db)).toEqual(kept)
    expect([kept.autonomy.mode, kept.defaultMode]).toEqual(['ask', 'default'])
  })
})
