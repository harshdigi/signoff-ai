// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// What each person may and may not do, asked of Firebase's own rules engine on this computer (needs Java). From here:
//   npx firebase-tools emulators:exec --project demo-signoff --only firestore "node rules-test.mjs"
const P = 'demo-signoff', root = `http://127.0.0.1:8787/v1/projects/${P}/databases/(default)/documents`, name = (p) => `projects/${P}/databases/(default)/documents/${p}`
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'), t = Math.floor(Date.now() / 1000)
const token = (uid, email, ok = true) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss: `https://securetoken.google.com/${P}`, aud: P, sub: uid, user_id: uid, iat: t, auth_time: t, exp: t + 3600, email, email_verified: ok, firebase: { identities: {}, sign_in_provider: 'password' } })}.`
const [mona, eve, fake] = [token('u1', 'Mona@Shop.test'), token('u2', 'eve@shop.test'), token('u3', 'mona@shop.test', false)]
const h = (who) => ({ 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${who}` } : {}) })
const get = (who, p) => fetch(`${root}/${p}`, { headers: h(who) }).then((r) => r.status)
const V = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue: v } : { stringValue: v }]))
const put = (who, p, f, time) => fetch(`${root}:commit`, { method: 'POST', headers: h(who), body: JSON.stringify({ writes: [{ update: { name: name(p), fields: V(f) }, ...(time ? { updateTransforms: [{ fieldPath: time, setToServerValue: 'REQUEST_TIME' }] } : {}) }] }) }).then((r) => r.status)
// As the app writes: only the fields named, the rest left as they are.
const patch = (who, p, f) => fetch(`${root}:commit`, { method: 'POST', headers: h(who), body: JSON.stringify({ writes: [{ update: { name: name(p), fields: V(f) }, updateMask: { fieldPaths: Object.keys(f) }, updateTransforms: [{ fieldPath: 'lastSeen', setToServerValue: 'REQUEST_TIME' }] }] }) }).then((r) => r.status)
const del = (who, p) => fetch(`${root}/${p}`, { method: 'DELETE', headers: h(who) }).then((r) => r.status)
const A = { email: 'mona@shop.test', version: '1.0.8' }, D = { sessions: 1, cards: 2, reviews: 3 }
await put('owner', 'policy/current', { mode: 'open' }); await put('owner', 'people/mona@shop.test', { free: true })
const day = Math.floor(Date.now() / 86400000), F = { email: 'mona@shop.test', kind: 'review', text: 'Good', stars: 5, quote: true, version: '1.0.8' }
const say = (who, id, f = F) => () => put(who, `feedback/${id}`, f, 'at')
const B = { email: 'mona@shop.test', kind: 'chat-start', error: 'Error: spawn failed', where: 'main/index.js:1:2', version: '1.1.0', system: 'darwin 15.1 arm64', count: 2, first: '2027-01-30', last: '2027-01-31' }
const broke = (who, id, f = B) => () => put(who, `failures/${id}`, f, 'at')
const cases = [
  ['mona: a failure report', 200, broke(mona, `u1_${day}_0`)], ['mona: the twentieth', 200, broke(mona, `u1_${day}_19`)], ['mona: a twenty-first', 403, broke(mona, `u1_${day}_20`)],
  ['mona: changes a report', 403, broke(mona, `u1_${day}_0`, { ...B, count: 3 })], ['mona: reads a report', 403, () => get(mona, `failures/u1_${day}_0`)], ['mona: lists reports', 403, () => get(mona, 'failures')],
  ['mona: a report for tomorrow', 403, broke(mona, `u1_${day + 1}_0`)], ['mona: a report of another kind', 403, broke(mona, `u1_${day}_1`, { ...B, kind: 'chat' })],
  ['mona: a long error', 403, broke(mona, `u1_${day}_1`, { ...B, error: 'x'.repeat(241) })], ['mona: an extra field in a report', 403, broke(mona, `u1_${day}_1`, { ...B, prompt: 'x' })],
  ["eve: a report under mona's name", 403, broke(eve, `u1_${day}_2`, { ...B, email: 'eve@shop.test' })], ['eve: a report as mona', 403, broke(eve, `u2_${day}_0`)],
  ['unconfirmed: a report', 403, broke(fake, `u3_${day}_0`)], ['nobody: a report', 403, broke(null, `u1_${day}_3`)],
  ['mona: sends feedback', 200, say(mona, `u1_${day}_0`)], ['mona: a second one', 200, say(mona, `u1_${day}_1`, { ...F, kind: 'suggestion', stars: 0 })],
  ['mona: changes what she sent', 403, say(mona, `u1_${day}_0`, { ...F, text: 'Bad' })], ['mona: reads it', 403, () => get(mona, `feedback/u1_${day}_0`)], ['mona: lists feedback', 403, () => get(mona, 'feedback')], ['mona: deletes it', 403, () => del(mona, `feedback/u1_${day}_0`)],
  ['mona: an eleventh name', 403, say(mona, `u1_${day}_10`)], ["mona: tomorrow's name", 403, say(mona, `u1_${day + 1}_0`)], ['mona: any name', 403, say(mona, 'hello')], ['mona: 6 stars', 403, say(mona, `u1_${day}_2`, { ...F, stars: 6 })], ['mona: too long', 403, say(mona, `u1_${day}_2`, { ...F, text: 'x'.repeat(2001) })], ['mona: another kind', 403, say(mona, `u1_${day}_2`, { ...F, kind: 'spam' })], ['mona: an extra field', 403, say(mona, `u1_${day}_2`, { ...F, free: true })],
  ['eve: as mona', 403, say(eve, `u2_${day}_0`)], ["eve: under mona's name", 403, say(eve, `u1_${day}_3`, { ...F, email: 'eve@shop.test' })], ['unconfirmed: feedback', 403, say(fake, `u3_${day}_0`)], ['nobody: feedback', 403, say(null, `u1_${day}_4`)],
  ['mona: reads the switches', 200, () => get(mona, 'policy/current')], ['mona: writes her account', 200, () => put(mona, 'accounts/u1', A, 'lastSeen')], ['mona: again', 200, () => put(mona, 'accounts/u1', { ...A, version: '1.0.9' }, 'lastSeen')],
  ['mona: reads her account', 200, () => get(mona, 'accounts/u1')], ['mona: reads her record', 200, () => get(mona, 'people/mona%40shop.test')], ['mona: her day', 200, () => put(mona, 'accounts/u1/days/2027-01-01', D)], ['mona: asks for access', 200, () => put(mona, 'requests/u1', { email: 'mona@shop.test' }, 'at')],
  ['eve: no record of her: not found, not refused', 404, () => get(eve, 'people/eve%40shop.test')],
  ['owner: blocks mona on her account', 200, () => fetch(`${root}/accounts/u1?updateMask.fieldPaths=blocked`, { method: 'PATCH', headers: h('owner'), body: JSON.stringify({ fields: V({ blocked: true }) }) }).then((r) => r.status)],
  ['mona: still checks in after that', 200, () => patch(mona, 'accounts/u1', { email: 'mona@shop.test', version: '1.1.0' })], ['mona: unblocks herself', 403, () => patch(mona, 'accounts/u1', { ...A, blocked: false })], ['mona: makes herself free', 403, () => patch(mona, 'accounts/u1', { ...A, free: true })], ['mona: wipes it by writing it whole', 403, () => put(mona, 'accounts/u1', A, 'lastSeen')],
  ['nobody: switches', 403, () => get(null, 'policy/current')], ['unconfirmed: switches', 403, () => get(fake, 'policy/current')], ["unconfirmed: mona's record", 403, () => get(fake, 'people/mona%40shop.test')], ['unconfirmed: account', 403, () => put(fake, 'accounts/u3', A, 'lastSeen')],
  ['mona: changes the lock', 403, () => put(mona, 'policy/current', { mode: 'locked' })], ['mona: makes herself paid', 403, () => put(mona, 'people/mona@shop.test', { free: true, paidUntil: '2099-01-01' })], ['mona: another policy', 403, () => put(mona, 'policy/x', { mode: 'open' })],
  ["eve: mona's record", 403, () => get(eve, 'people/mona%40shop.test')], ["eve: mona's account", 403, () => get(eve, 'accounts/u1')], ["eve: writes mona's account", 403, () => put(eve, 'accounts/u1', A, 'lastSeen')], ["eve: mona's days", 403, () => put(eve, 'accounts/u1/days/2027-01-01', D)], ["eve: mona's email on her own", 403, () => put(eve, 'accounts/u2', A, 'lastSeen')], ["eve: request as mona", 403, () => put(eve, 'requests/u2', { email: 'mona@shop.test' }, 'at')],
  ['mona: extra field', 403, () => put(mona, 'accounts/u1', { ...A, free: true }, 'lastSeen')], ['mona: her own time', 403, () => put(mona, 'accounts/u1', { ...A, lastSeen: '2020' })], ['mona: long version', 403, () => put(mona, 'accounts/u1', { ...A, version: 'x'.repeat(21) }, 'lastSeen')], ['mona: words as totals', 403, () => put(mona, 'accounts/u1/days/2027-01-02', { ...D, cards: 'many' })], ['mona: odd day', 403, () => put(mona, 'accounts/u1/days/yesterday', D)],
  ['mona: deletes her account (joined date)', 403, () => del(mona, 'accounts/u1')], ['mona: lists people', 403, () => get(mona, 'people')], ['mona: lists accounts', 403, () => get(mona, 'accounts')], ['mona: lists requests', 403, () => get(mona, 'requests')], ['mona: another collection', 403, () => put(mona, 'junk/1', { a: 'b' })]
]
let bad = 0
for (const [what, want, run] of cases) { const got = await run(); if (got !== want) { bad++; console.log(`WRONG ${what}: wanted ${want}, got ${got}`) } }
console.log(`${cases.length - bad} of ${cases.length} as wanted`)
process.exit(bad ? 1 : 0)
