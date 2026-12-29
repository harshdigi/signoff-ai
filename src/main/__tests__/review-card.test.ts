// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { fileStatus, sensitiveFiles, signOff } from '../../renderer/src/board/review-card'
import { reviewOnYou } from '../../shared/need-notice'

type Gated = Parameters<typeof sensitiveFiles>[0] & Parameters<typeof signOff>[0]
const file = (id: string, path: string, added = 'x', verdict: Gated['changes'][number]['verdict'] = 'pending'): Gated['changes'][number] => ({ id, file: path, diff: `@@ -1 +1 @@\n+  ${added}`, verdict })
const review = (sensitive: Gated['sensitive'], ...changes: Gated['changes']): Gated => ({ sensitive, changes })
const [A, B, C] = [file('C1', 'db/migrate/1_add.rb'), file('C2', 'app/pay.rb', 'refund(order)'), file('C3', 'app/data.ts')]

describe('which files are sensitive', () => {
  it('none in an ordinary review', () => expect(sensitiveFiles(review([], A, B))).toEqual(new Set()))
  it('a rule names them by path, or by an added line', () => {
    expect(sensitiveFiles(review([{ area: 'migration', why: ['db/migrate/1_add.rb'] }], A, B, C))).toEqual(new Set(['C1']))
    expect(sensitiveFiles(review([{ area: 'money', why: ['"refund(order)"'] }], A, B, C))).toEqual(new Set(['C2']))
  })
  it('Claude names a file in its reason; a longer name that ends the same is not it', () => {
    expect(sensitiveFiles(review([{ area: 'claude', why: ['Changes a promise (data.ts:12)'] }], A, B, C))).toEqual(new Set(['C3']))
    expect(sensitiveFiles(review([{ area: 'claude', why: ['Changes metadata.ts'] }], A, B, C)).size).toBe(3)
  })
  it('a reason that points at no file, or a list cut at its limit: every file', () => {
    expect(sensitiveFiles(review([{ area: 'claude', why: ['A merchant promise'] }], A, B, C)).size).toBe(3)
    expect(sensitiveFiles(review([{ area: 'migration', why: Array<string>(5).fill('db/migrate/1_add.rb') }], A, B, C)).size).toBe(3)
  })
})

describe('the one sign-off button', () => {
  it('names how many files it signs, sensitive or not: nothing has to be opened first', () => {
    expect(signOff(review([{ area: 'migration', why: ['db/migrate/1_add.rb'] }], A, B, C))).toEqual({ waiting: 0, label: 'Sign off all 3 files', hint: undefined })
    expect(signOff(review([], A)).label).toBe('Sign off')
  })
  it('waits while Claude makes a change you asked for, and is then not on you; a question holds nothing', () => {
    const asked = review([], file('C1', 'a.rb', 'x', 'reject'), B)
    expect(signOff(asked)).toMatchObject({ waiting: 1, hint: 'Claude is changing 1 file you asked about; this card updates when it is done' })
    expect(reviewOnYou({ status: 'open', ...asked })).toBe(false)
    const question = review([], file('C1', 'a.rb', 'x', 'question'), B)
    expect([signOff(question).waiting, reviewOnYou({ status: 'open', ...question }), reviewOnYou({ status: 'accepted', ...question })]).toEqual([0, true, false])
  })
})

describe('what a file says', () => {
  type Facts = Parameters<typeof fileStatus>[0]
  const at = (over: Partial<Facts>, version = 1, open = true): string => fileStatus({ verdict: 'pending', comment: null, version: 1, thread: [], ...over }, version, open)[0]
  const said = (who: string): Facts['thread'] => [{ who, text: 't', verdict: null, at: '' }]
  it('nothing on a first look; updated only in the version that changed it', () => {
    expect([at({}), at({ version: 2 }, 2), at({ version: 2 }, 3), at({}, 2)]).toEqual(['', 'updated', '', ''])
  })
  it('signed off only once the review is', () => expect([at({ verdict: 'accept' }), at({ verdict: 'accept' }, 1, false)]).toEqual(['', 'signed off']))
  it('a request and a question, before and after Claude comes back', () => {
    expect(at({ verdict: 'reject', comment: 'x', thread: said('you') })).toBe('Claude is changing it')
    expect(at({ comment: 'x', thread: said('you') }, 2)).toBe('not changed since you asked')
    expect(at({ comment: 'x', thread: said('s') })).toBe('Claude answered')
    expect([at({ verdict: 'question', comment: 'x', thread: said('you') }), at({ verdict: 'question', comment: 'x', thread: said('s') })]).toEqual(['question asked', 'Claude answered'])
  })
})
