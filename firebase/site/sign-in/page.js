// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js'
import { createUserWithEmailAndPassword, getAuth, inMemoryPersistence, OAuthProvider, sendEmailVerification, sendPasswordResetEmail, setPersistence, signInWithEmailAndPassword, signInWithPopup } from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js'
import { enabledMethods, handOver, inWords } from './methods.js'

const $ = (id) => document.getElementById(id)
const say = (text) => { $('say').textContent = text }
const app = handOver(location.hash)
history.replaceState(null, '', location.pathname) // the one-time code does not stay in the address or the history

if (!app) {
  say('Open Signoff AI and press Sign in: it brings you here. ')
  $('say').append(Object.assign(document.createElement('a'), { href: '/install/', textContent: 'Do not have it yet?' }))
}
else await start()

async function start() {
  // Firebase Hosting serves the project's own settings here, so none are written into this page.
  const config = await (await fetch('/__/firebase/init.json')).json()
  const auth = getAuth(initializeApp(config))
  await setPersistence(auth, inMemoryPersistence) // nobody stays signed in in this browser
  const methods = await enabledMethods(config.apiKey)

  const run = async (work) => {
    $('problem').textContent = ''
    for (const b of document.querySelectorAll('button')) b.disabled = true
    try { await work() } catch (e) { $('problem').textContent = inWords(e) }
    for (const b of document.querySelectorAll('button')) b.disabled = false
  }
  // An email someone typed is not theirs until they open the link sent to it.
  const signedIn = async (user) => {
    if (!user.email) throw new Error('this account has no email address')
    if (user.emailVerified) return done(user)
    await sendEmailVerification(user)
    for (const id of ['providers', 'password']) $(id).hidden = true
    $('confirm').hidden = false
    say(`We sent a link to ${user.email}. Open it, then come back here.`)
  }
  const done = async (user) => {
    await user.getIdToken(true)
    const form = Object.assign(document.createElement('form'), { method: 'POST', action: app.action, hidden: true })
    for (const [name, value] of [['code', app.code], ['token', user.refreshToken]]) form.append(Object.assign(document.createElement('input'), { name, value }))
    document.body.append(form)
    form.submit()
  }

  for (const [id, name] of methods.providers) {
    const provider = new OAuthProvider(id)
    provider.addScope('email')
    const b = Object.assign(document.createElement('button'), { textContent: `Continue with ${name}` })
    b.onclick = () => run(async () => signedIn((await signInWithPopup(auth, provider)).user))
    $('providers').append(b)
  }
  $('password').hidden = !methods.password
  $('password').onsubmit = (e) => {
    e.preventDefault()
    const { email, password } = $('password')
    const way = e.submitter?.value === 'new' ? createUserWithEmailAndPassword : signInWithEmailAndPassword
    void run(async () => signedIn((await way(auth, email.value.trim(), password.value)).user))
  }
  $('forgot').onclick = () => run(async () => {
    const email = $('password').email.value.trim()
    if (!email) { $('problem').textContent = 'Type your email first.'; return }
    await sendPasswordResetEmail(auth, email)
    say(`If ${email} has an account, a link to set a new password is on its way.`)
  })
  $('confirmed').onclick = () => run(async () => {
    await auth.currentUser.reload()
    if (auth.currentUser.emailVerified) return done(auth.currentUser)
    $('problem').textContent = 'Not confirmed yet. Open the link in the email first.'
  })
  $('again').onclick = () => run(async () => { await sendEmailVerification(auth.currentUser); say(`Sent again to ${auth.currentUser.email}.`) })
  say(methods.password || methods.providers.length ? 'It is free.' : 'No way to sign in is turned on yet.')
}
