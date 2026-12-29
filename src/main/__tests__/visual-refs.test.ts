// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { looksLikeSymbol, symbolsIn } from '../../shared/code-symbol'
import { looksLikeRef } from '../../renderer/src/ide/code-ref'
import { checkRef, checkRefs, MAX_REFS } from '../visual-refs'

// The file:line a visual block cites is checked by the app (SIGNOFF-61/D4): inside the open folder's repos only,
// the line must exist, and a name on the box must be near it.
let top: string
let folder: string
let shop: string
let web: string
const RUBY = ['# Pays a refund back the way the customer paid.', 'class RefundService', '  MIN_EMAIL_AMOUNT = 1.00', '', '  def call(order)', '    payment = order.payments.captured.last', '  end', 'end', ...Array.from({ length: 12 }, () => ''), '  def notify(order)', '  end'].join('\n')

beforeAll(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'visual-refs-')))
  folder = join(top, 'work')
  shop = join(folder, 'shop_service')
  web = join(folder, 'shop_web')
  mkdirSync(join(shop, 'app/services'), { recursive: true })
  mkdirSync(join(web, 'src'), { recursive: true })
  writeFileSync(join(shop, 'app/services/refund_service.rb'), RUBY)
  writeFileSync(join(shop, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]))
  writeFileSync(join(web, 'src/cart.ts'), 'export function cartTotal(): number {\n  return 1\n}\n')
  // Outside the open folder: a secret, and two ways a ref might try to reach it.
  writeFileSync(join(top, 'secret.rb'), 'TOKEN = 1\n')
  symlinkSync(join(top, 'secret.rb'), join(shop, 'app/link.rb'))
})
afterAll(() => rmSync(top, { recursive: true, force: true }))
const check = (ref: string, label: string | null = null, roots = [shop, web]): ReturnType<typeof checkRef> => checkRef(roots, folder, ref, label)

describe('a ref inside the open folder', () => {
  it('is verified when the file and the line exist and the label names nothing in code', () => {
    expect(check('app/services/refund_service.rb:5', 'Refund button')).toEqual({ state: 'verified', root: shop, path: 'app/services/refund_service.rb', line: 5, why: 'app/services/refund_service.rb has line 5' })
  })
  it('is verified when the name on the box is near the line, by its full name or its last part', () => {
    expect(check('app/services/refund_service.rb:5', 'RefundService#call')).toMatchObject({ state: 'verified', line: 5, why: 'RefundService#call is at app/services/refund_service.rb:5' })
    expect(check('app/services/refund_service.rb:8', 'MIN_EMAIL_AMOUNT is the floor')).toMatchObject({ state: 'verified' }) // 5 lines away
    expect(check('src/cart.ts:1', 'cartTotal()')).toMatchObject({ state: 'verified', root: web, path: 'src/cart.ts' })
  })
  it('is not checked when the name is nowhere near that line, and still opens', () => {
    expect(check('app/services/refund_service.rb:21', 'RefundService#call')).toEqual({ state: 'unchecked', root: shop, path: 'app/services/refund_service.rb', line: 21, why: 'RefundService#call is not within 5 lines of line 21' })
    expect(check('app/services/refund_service.rb:5', 'GiftCardRefund#issue!')).toMatchObject({ state: 'unchecked' })
  })
  it('is not checked when the line is past the end, and opens at the last line', () => {
    expect(check('app/services/refund_service.rb:400', 'Refund button')).toEqual({ state: 'unchecked', root: shop, path: 'app/services/refund_service.rb', line: 22, why: 'Line 400 is past the end: the file has 22 lines' })
  })
  it('with no line (a change map’s file) cites the file only: verified when it is there', () => {
    expect(check('app/services/refund_service.rb')).toEqual({ state: 'verified', root: shop, path: 'app/services/refund_service.rb', line: 1, why: 'app/services/refund_service.rb is there (no line was cited)' })
    expect(check('app/services/gone.rb')).toMatchObject({ state: 'missing' })
  })
  it('a file that is not text is found, with the reason it was not read', () => {
    expect(check('logo.png:1')).toMatchObject({ state: 'unchecked', root: shop, path: 'logo.png', why: 'logo.png is a binary file' })
  })
  it('is looked for in the session’s own repo first, then the others, then from the open folder', () => {
    writeFileSync(join(web, 'README.md'), 'web\n')
    writeFileSync(join(shop, 'README.md'), 'shop\n')
    expect(check('README.md:1', null, [web, shop])).toMatchObject({ root: web })
    expect(check('README.md:1', null, [shop, web])).toMatchObject({ root: shop })
    expect(check('shop_web/src/cart.ts:2')).toMatchObject({ state: 'verified', root: web, path: 'src/cart.ts', line: 2 })
    expect(check(join(shop, 'app/services/refund_service.rb') + ':2', 'RefundService')).toMatchObject({ state: 'verified', root: shop, path: 'app/services/refund_service.rb' })
  })
})

describe('a ref the app will not open', () => {
  it('no such file: missing', () => {
    expect(check('app/services/gone.rb:3')).toEqual({ state: 'missing', why: 'No such file in the open folder' })
    expect(check(join(shop, 'app/gone.rb') + ':3')).toEqual({ state: 'missing', why: 'No such file in the open folder' })
    expect(check('app/services:3')).toMatchObject({ state: 'missing' }) // a folder
    expect(check('')).toEqual({ state: 'missing', why: 'Not a file:line' })
  })
  it('outside the allowed roots: by an absolute path, by "..", or through a symlink', () => {
    const outside = { state: 'outside', why: 'Outside the open folder: not opened' }
    expect(check(join(top, 'secret.rb') + ':1')).toEqual(outside)
    expect(check('/etc/hosts:1')).toEqual(outside)
    expect(check('../../secret.rb:1')).toEqual(outside)
    expect(check('app/../../../secret.rb:1')).toEqual(outside)
    expect(check('app/link.rb:1', 'TOKEN')).toEqual(outside)
    // A repo that is not one of the roots is outside too, even inside the open folder.
    expect(check('src/cart.ts:1', null, [shop])).toEqual({ state: 'missing', why: 'No such file in the open folder' })
    expect(check(join(web, 'src/cart.ts') + ':1', null, [shop])).toEqual(outside)
  })
  it('a batch is answered in order, and capped', () => {
    expect(checkRefs([shop], folder, [{ ref: 'app/services/refund_service.rb:2', label: 'RefundService' }, { ref: 'nope.rb:1' }]).map((c) => c.state)).toEqual(['verified', 'missing'])
    expect(checkRefs([shop], folder, Array.from({ length: MAX_REFS + 5 }, () => ({ ref: 'nope.rb:1' })))).toHaveLength(MAX_REFS)
  })
})

describe('names of things in code', () => {
  it('are told from plain words, for code links and for the ref check alike', () => {
    for (const yes of ['RefundService#call', 'Foo::Bar', 'Foo.bar', 'GiftCardRefund', 'MIN_EMAIL_AMOUNT', 'gift_cards', 'top_up!']) expect(looksLikeSymbol(yes), yes).toBe(true)
    for (const no of ['refund', 'Refund', 'OK', 'eu', 'POST', '/refunds', 'refund_service.rb']) expect(looksLikeSymbol(no), no).toBe(false)
    expect(symbolsIn('RefundService#call picks the method (see MIN_EMAIL_AMOUNT).')).toEqual(['RefundService#call', 'MIN_EMAIL_AMOUNT'])
    expect(symbolsIn('Paid with a gift card?')).toEqual([])
    expect(symbolsIn('POST /refunds')).toEqual([])
    // Code links in messages keep working as before: paths and names.
    for (const yes of ['app/models/order.rb:12', 'spec/x_spec.rb', 'Foo::Bar#baz', 'DEFAULT_REGION', 'fetch_customer!']) expect(looksLikeRef(yes), yes).toBe(true)
    for (const no of ['true', 'two words', 'OK', '']) expect(looksLikeRef(no), no).toBe(false)
  })
})
