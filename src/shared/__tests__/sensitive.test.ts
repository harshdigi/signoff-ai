// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { addedLines, AREA_NAMES, badPattern, globRe, match, rulesFor, SUGGESTED, unlabelled, type Rules } from '../sensitive'

// SIGNOFF-44-REVIEW: what makes a proposal sensitive, and the labels on its summary points.
describe('sensitive rules', () => {
  it('globs: ** any depth, * one part, character classes kept', () => {
    expect(['app/controllers/api/v1/x.rb', 'controllers/api/x.rb', 'app/controllers/apix/x.rb'].map((p) => globRe('**/controllers/api/**').test(p))).toEqual([true, true, false])
    expect(['src/payouts_service.rb', 'payout.ts', 'a/b/payout/c.rb'].map((p) => globRe('**/*payout*').test(p))).toEqual([true, true, false])
    expect(['api/v1/x', 'api/vx/x'].map((p) => globRe('**/api/v[0-9]*/**').test(p))).toEqual([true, false])
  })

  it('the suggested set matches each area by path or by an added line, and leaves plain code alone', () => {
    const areas = (files: string[], added: string[] = []): string[] => match(SUGGESTED, files, added).map((h) => h.area)
    expect(areas(['app/services/payments/create.rb'])).toEqual(['money'])
    expect(areas(['app/models/pii/customer.rb'])).toEqual(['personal'])
    expect(areas(['app/x.rb'], ['user.date_of_birth = params[:dob]'])).toEqual(['personal'])
    expect(areas(['lib/auth/session.ts'])).toEqual(['auth'])
    expect(areas(['db/migrate/20261104_add.rb'])).toEqual(['migration'])
    expect(areas(['src/main/store/migrate-28.sql'])).toEqual(['migration'])
    expect(areas(['app/controllers/api/v1/orders_controller.rb'])).toEqual(['api'])
    expect(areas(['app/x.rb'], ['  token = "abcd1234efgh"'])).toEqual(['secrets'])
    expect(areas(['app/x.rb'], ['card.cvv = params[:cvv]'])).toEqual(['money'])
    expect(areas(['src/renderer/src/board/Cards.tsx', 'src/main/chat.ts'], ['<div className="card">dashboard card</div>'])).toEqual([])
  })

  // SIGNOFF-60: the shipped set is for any project, not one line of business.
  it('the suggested set is six generic areas with plain names', () => {
    expect(SUGGESTED.map((r) => r.area)).toEqual(['auth', 'money', 'personal', 'migration', 'api', 'secrets'])
    expect(SUGGESTED.map((r) => AREA_NAMES[r.area])).toEqual(['Sign-in and access', 'Payments and money', 'Personal data', 'Database changes', 'Public API', 'Secrets'])
  })
  it('the suggested set names nothing from a payments company', () => {
    const shipped = JSON.stringify(SUGGESTED).toLowerCase()
    for (const word of ['payout', 'remittance', 'settlement', 'payin', 'aadhaar', 'kyc', 'rfi', 'card_issu', 'merchant', 'fx_rate', 'pan_number', '\\\\bpan\\\\b', 'checkout']) expect(shipped, word).not.toContain(word)
    const areas = (files: string[], added: string[] = []): string[] => match(SUGGESTED, files, added).map((h) => h.area)
    expect(areas(['app/services/payouts/create.rb', 'app/models/customer_kyc.rb', 'src/components/cards/Tile.tsx'], ['map.pan(dx, dy)'])).toEqual([])
  })
  it('rules saved before the neutral set keep their areas', () => {
    const saved: Rules = { default: [{ area: 'kyc', paths: ['**/kyc/**'], words: [] }, { area: 'card', paths: [], words: [] }, { area: 'merchant', paths: [], words: [] }], folders: {} }
    expect(badPattern(saved)).toBeNull()
    expect(match(saved.default, ['app/kyc/doc.rb'], [])).toEqual([{ area: 'kyc', why: ['app/kyc/doc.rb'] }])
    expect(saved.default.map((r) => AREA_NAMES[r.area])).toEqual(['Identity checks (older rule)', 'Card data (older rule)', 'Public API (older rule)'])
  })

  it('says why: the files and lines that matched, at most five', () => {
    expect(match(SUGGESTED, ['a/refund.rb', 'b/refund_job.rb'], [])).toEqual([{ area: 'money', why: ['a/refund.rb', 'b/refund_job.rb'] }])
  })

  it('a folder with its own rules uses them; the longest folder wins; others use the default', () => {
    const own = [{ area: 'money' as const, paths: ['**/x*'], words: [] }]
    const deeper = [{ area: 'kyc' as const, paths: ['**/y*'], words: [] }]
    const rules: Rules = { default: SUGGESTED, folders: { '/r/svc': own, '/r/svc/sub': deeper } }
    expect([rulesFor(rules, '/r/svc'), rulesFor(rules, '/r/svc/app'), rulesFor(rules, '/r/svc/sub/z'), rulesFor(rules, '/r/svc2'), rulesFor(rules, '/other')])
      .toEqual([own, own, deeper, SUGGESTED, SUGGESTED])
  })

  it('refuses a word that is not a valid pattern, and an unknown area', () => {
    expect(badPattern({ default: SUGGESTED, folders: {} })).toBeNull()
    expect(badPattern({ default: [{ area: 'money', paths: [], words: ['(open'] }], folders: {} })).toBe('not a valid pattern: (open')
    expect(badPattern({ default: [], folders: { '/r': [{ area: 'nope' as never, paths: [], words: [] }] } })).toBe('unknown area nope')
  })

  it('every bullet needs [verified <evidence>] or [inferred]; prose and headings are free', () => {
    expect(unlabelled([
      'Why this change:', '- [verified src/a.ts:12] adds the gate', '- [inferred] callers are internal', '  * [verified test: board.test] accept refused',
      '- [verified] no evidence given', '- plain point', '* [inferred]', 'Closing line.'
    ].join('\n'))).toEqual(['- [verified] no evidence given', '- plain point', '* [inferred]'])
  })

  it('reads added lines from a diff, not the file header', () => {
    expect(addedLines('--- a/x\n+++ b/x\n@@\n+new\n-old\n ctx\n+again')).toEqual(['new', 'again'])
  })
})
