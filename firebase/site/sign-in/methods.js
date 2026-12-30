// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Which ways to sign in are turned on in the Firebase console. The page asks Firebase, so turning one on or off
// there is all it takes: no change here, and no new version of the app.
// - A method is left out only when Firebase says it is off. Any other answer keeps it, and pressing it says why.
export const PROVIDERS = [
  ['google.com', 'Google'], ['apple.com', 'Apple'], ['microsoft.com', 'Microsoft'], ['github.com', 'GitHub'],
  ['facebook.com', 'Facebook'], ['twitter.com', 'X'], ['yahoo.com', 'Yahoo']
]
const OFF = ['OPERATION_NOT_ALLOWED', 'PASSWORD_LOGIN_DISABLED', 'INVALID_PROVIDER_ID', 'CONFIGURATION_NOT_FOUND']

export async function enabledMethods(key, ask = fetch) {
  const on = async (method, body) => {
    try {
      const r = await ask(`https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const said = (await r.json()).error?.message ?? ''
      return !OFF.some((code) => said.startsWith(code))
    } catch { return true }
  }
  const [password, ...providers] = await Promise.all([
    // An address that cannot exist: only the "turned off" answer matters.
    on('signInWithPassword', { email: 'nobody@signoff.invalid', password: 'not-a-password' }),
    ...PROVIDERS.map(([providerId]) => on('createAuthUri', { providerId, continueUri: 'http://localhost' }))
  ])
  return { password, providers: PROVIDERS.filter((_, i) => providers[i]) }
}

// Where to hand the sign-in: the port and one-time code the app put after the # of its link. null: not from the app.
export function handOver(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ''))
  const [port, code] = [Number(p.get('port')), p.get('code') ?? '']
  return Number.isInteger(port) && port > 1023 && port < 65536 && /^[\w-]{32}$/.test(code) ? { action: `http://127.0.0.1:${port}/signed-in`, code } : null
}
const SAYS = {
  'auth/invalid-credential': 'That email and password do not match.', 'auth/wrong-password': 'That email and password do not match.', 'auth/user-not-found': 'That email and password do not match.',
  'auth/email-already-in-use': 'There is already an account with this email. Press Sign in.', 'auth/weak-password': 'Use a longer password.',
  'auth/account-exists-with-different-credential': 'You signed in with this email another way before. Use that one.', 'auth/operation-not-allowed': 'This way to sign in is turned off.',
  'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow it and try again.', 'auth/too-many-requests': 'Too many tries. Wait a few minutes.', 'auth/user-disabled': 'This account is turned off.',
  'auth/popup-closed-by-user': '', 'auth/cancelled-popup-request': ''
}
export const inWords = (e) => SAYS[e.code] ?? `Something went wrong (${e.code ?? e.message}).`
