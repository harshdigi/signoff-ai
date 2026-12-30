// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { ASK_AGAIN, askNow, ENOUGH_USE, FEEDBACK_KINDS, feedbackProblem, quietUntil, type Feedback } from '../../shared/feedback'
import { NO_ACCESS_SERVICE } from '../access-desk'
import { FEEDBACK_FIELDS, sendFeedback } from '../access-service'

const C = { firebaseKey: 'k', firebaseProject: 'shop' }
const WHO = { uid: 'u1', email: 'mona@shop.test', refreshToken: 'r0' }
const say = (over: Partial<Feedback> = {}): Feedback => ({ kind: 'suggestion', text: 'Bigger buttons', stars: 0, quote: false, ...over })
type Write = { update: { name: string; fields: Record<string, unknown> }; currentDocument: { exists: boolean }; updateTransforms: { fieldPath: string }[] }
// commits: the status of each save, in turn.
const server = (...commits: number[]): { f: typeof fetch; writes: Write[] } => {
  const writes: Write[] = []
  const f = (async (url: string, init: RequestInit) => {
    const saved = url.endsWith(':commit')
    if (saved) writes.push((JSON.parse(String(init.body)) as { writes: Write[] }).writes[0])
    return new Response(JSON.stringify(url.includes('v1/token') ? { id_token: 'id', refresh_token: 'r' } : { error: { message: 'said no' } }), { status: saved ? commits.shift() ?? 200 : 200, headers: { date: 'Fri, 01 Jan 2027 00:00:00 GMT' } })
  }) as unknown as typeof fetch
  return { f, writes }
}

describe('sending feedback', () => {
  it('saves exactly what you typed, your email and the version, under today\'s first free name', async () => {
    const { f, writes } = server()
    await sendFeedback(C, WHO, '1.0.8', say({ kind: 'review', text: ' Love it ', stars: 5, quote: true }), f)
    const [w] = writes
    expect(w.update.name.split('/').slice(-2)).toEqual(['feedback', 'u1_20819_0'])
    expect(w.update.fields).toEqual({ email: { stringValue: 'mona@shop.test' }, kind: { stringValue: 'review' }, text: { stringValue: 'Love it' }, stars: { integerValue: '5' }, quote: { booleanValue: true }, version: { stringValue: '1.0.8' } })
    expect([w.currentDocument, [...Object.keys(w.update.fields), ...w.updateTransforms.map((t) => t.fieldPath)]]).toEqual([{ exists: false }, [...FEEDBACK_FIELDS]])
  })
  it('a taken name goes to the next; the eleventh of the day says so; a real failure is not hidden', async () => {
    const third = server(409, 403, 200)
    await sendFeedback(C, WHO, '1', say(), third.f)
    expect(third.writes.map((w) => w.update.name.at(-1))).toEqual(['0', '1', '2'])
    await expect(sendFeedback(C, WHO, '1', say(), server(...Array<number>(10).fill(403)).f)).rejects.toThrow('You can send 10 a day')
    await expect(sendFeedback(C, WHO, '1', say(), server(503).f)).rejects.toThrow('Feedback was not sent: said no')
  })
  it('refuses what is not ready, before anything is sent', async () => {
    const { f, writes } = server()
    await expect(sendFeedback(C, WHO, '1', say({ text: ' ' }), f)).rejects.toThrow('Write a few words')
    expect(writes).toEqual([])
    expect([say({ kind: 'review', text: '', stars: 4 }), say({ kind: 'review', stars: 0 }), say({ kind: 'review', stars: 6 }), say({ stars: 3 }), say({ text: 'x'.repeat(2001) })].map(feedbackProblem))
      .toEqual([null, 'Pick 1 to 5 stars.', 'Pick 1 to 5 stars.', 'Pick 1 to 5 stars.', 'Keep it under 2000 characters.'])
  })
  it('the rules allow the same fields and kinds, and nobody to read or change them', () => {
    const rules = readFileSync(join(__dirname, '../../../firebase/firestore.rules'), 'utf8')
    const block = rules.slice(rules.indexOf('match /feedback/'), rules.indexOf('match /failures/'))
    expect(block).toContain(`hasOnly([${FEEDBACK_FIELDS.map((f) => `'${f}'`).join(', ')}])`)
    expect(block).toContain(`in [${FEEDBACK_KINDS.map((k) => `'${k.id}'`).join(', ')}]`)
    expect(block.match(/allow (\w+)/g)).toEqual(['allow create'])
  })
  it('a copy without the account service says it cannot send', async () => {
    await expect(NO_ACCESS_SERVICE.feedback(say())).rejects.toThrow('built without the account service')
  })
})

it('asks after real use: 20 answers on 3 days; quiet for 60 days after Not now and half a year after sending', () => {
  const now = 1_800_000_000_000
  expect([[20, 3], [19, 3], [500, 2], [0, 0]].map(([answers, days]) => askNow({ answers, days }, null, now))).toEqual([true, false, false, false])
  for (const why of ['notNow', 'sent'] as const) expect([askNow(ENOUGH_USE, quietUntil(why, now), now + ASK_AGAIN[why] - 1), askNow(ENOUGH_USE, quietUntil(why, now), now + ASK_AGAIN[why])], why).toEqual([false, true])
})
