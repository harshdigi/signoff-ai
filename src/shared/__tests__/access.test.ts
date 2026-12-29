// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { accessFor, isOlder, readPerson, readPolicy, together, UNKNOWN_PERSON, type Person, type Policy } from '../access'

const NOW = Date.parse('2027-03-10T12:00:00Z')
const [YESTERDAY, TOMORROW] = ['2027-03-09T12:00:00Z', '2027-03-11T12:00:00Z']
const policy = (over: Record<string, unknown> = {}): Policy => readPolicy({ mode: 'open', ...over })
const who = (over: Partial<Person> = {}): Person => ({ ...UNKNOWN_PERSON, ...over })
const at = (p: Policy, person = who(), version = '1.2.0'): ReturnType<typeof accessFor> => accessFor(p, person, version, NOW)

describe('who may use the app', () => {
  it('each mode, for a stranger and for someone on the free list', () => {
    const free = who({ free: true })
    const both = (mode: string): string[] => [at(policy({ mode })).state, at(policy({ mode }), free).state]
    expect({ open: both('open'), allowlist: both('allowlist'), paid: both('paid'), locked: both('locked') })
      .toEqual({ open: ['ok', 'ok'], allowlist: ['not-invited', 'ok'], paid: ['payment-required', 'ok'], locked: ['locked', 'ok'] })
  })
  it('a block stops anyone, also in open and on the free list', () => {
    expect(at(policy(), who({ blocked: true, free: true, paidUntil: TOMORROW })).state).toBe('blocked')
  })
  it('paid: until tomorrow is in, until yesterday is out', () => {
    expect([TOMORROW, YESTERDAY].map((paidUntil) => at(policy({ mode: 'paid' }), who({ paidUntil })).state)).toEqual(['ok', 'payment-required'])
  })
  it('everyone who joined before a date can stay free', () => {
    const p = policy({ mode: 'paid', freeIfJoinedBefore: '2027-01-01' })
    expect(['2026-12-31T23:00:00Z', '2027-01-01T00:00:00Z', null].map((joinedAt) => at(p, who({ joinedAt })).state)).toEqual(['ok', 'payment-required', 'payment-required'])
  })
  it('payment from a date: a notice before it, a stop after it; none for those who owe nothing', () => {
    expect(at(policy({ mode: 'paid', payFrom: TOMORROW }))).toEqual({ state: 'ok', notice: { kind: 'payment-soon', from: TOMORROW } })
    expect(at(policy({ mode: 'paid', payFrom: YESTERDAY })).state).toBe('payment-required')
    expect(at(policy({ mode: 'paid', payFrom: TOMORROW }), who({ free: true }))).toEqual({ state: 'ok', notice: null })
  })
})

describe('updates', () => {
  it('versions compare by number', () => {
    expect([isOlder('1.0.9', '1.0.10'), isOlder('1.0.10', '1.0.9'), isOlder('1.2', '1.2.0'), isOlder('1.9.9', '2')]).toEqual([true, false, false, true])
  })
  it('a newer release is announced, the one you have is not', () => {
    expect(['1.3.0', '1.2.0', '1.1.0'].map((latestVersion) => at(policy({ latestVersion })).notice)).toEqual([{ kind: 'update-available', version: '1.3.0' }, null, null])
  })
  it('too old: a notice until the date, then a stop, also for the free list', () => {
    const p = (minVersionFrom?: string): Policy => policy({ minVersion: '1.3.0', latestVersion: '1.4.0', minVersionFrom })
    expect(at(p(TOMORROW))).toEqual({ state: 'ok', notice: { kind: 'update-soon', version: '1.4.0', from: TOMORROW } })
    expect([at(p(YESTERDAY)).state, at(p()).state, at(p(), who({ free: true })).state, at(p(), who(), '1.3.0').state]).toEqual(['update-required', 'update-required', 'update-required', 'ok'])
  })
  it('two dates ahead: the nearer one is told', () => {
    const p = policy({ mode: 'paid', payFrom: '2027-03-20', minVersion: '1.3.0', minVersionFrom: TOMORROW })
    expect(at(p).notice?.kind).toBe('update-soon')
    expect(accessFor({ ...p, minVersionFrom: '2027-03-30' }, who(), '1.2.0', NOW).notice?.kind).toBe('payment-soon')
  })
})

describe('records typed by hand', () => {
  it('a mistake refuses the whole policy, naming the field', () => {
    for (const [bad, says] of [[{ mode: 'opne' }, 'mode is not one of'], [{ mode: 'paid', payFrom: 'soon' }, 'payFrom is not a date'], [{ mode: 'open', minVersion: 'v2' }, 'minVersion is not a version'],
      [{ mode: 'paid', payUrl: 'http://pay.example' }, 'payUrl is not an https address'], [{ mode: 'open', contributeUrl: 'javascript:alert(1)' }, 'contributeUrl is not an https'], [{}, 'mode is not one of']] as const)
      expect(() => readPolicy(bad)).toThrow(says)
    expect(() => readPerson({ blocked: 'yes' }, null)).toThrow('blocked is not true or false')
  })
  it('true and false typed as text count: a block must not be lost to the field type', () => {
    expect(readPerson({ blocked: 'true', free: ' False ' }, null)).toEqual(who({ blocked: true }))
    expect(readPerson({ blocked: '', free: true }, null)).toEqual(who({ free: true }))
  })
  it('written in either place counts: people and accounts', () => {
    expect(together(who({ free: true }), who({ blocked: true, joinedAt: YESTERDAY }))).toEqual(who({ free: true, blocked: true, joinedAt: YESTERDAY }))
    expect([together(who({ paidUntil: YESTERDAY }), who({ paidUntil: TOMORROW })).paidUntil, together(who(), who({ paidUntil: TOMORROW })).paidUntil]).toEqual([TOMORROW, TOMORROW])
  })
  it('a person with no record is unknown, not blocked', () => expect(readPerson(null, YESTERDAY)).toEqual(who({ joinedAt: YESTERDAY })))
})
