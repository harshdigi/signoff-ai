// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { refusal, type AccessPage, type AccessView, type DayCounts } from '../shared/access-view'
import type { FailuresView } from '../shared/failures'
import type { Feedback, Usage } from '../shared/feedback'
import { CHECK_EVERY_MS, type AccessKeeper, type SignedIn } from './access-keeper'
import type { SignInWait } from './browser-sign-in'

// Access as the app uses it (SIGNOFF-68): what the window shows, and whether a session may start or a message go out.
// - A copy built without the account service has no desk behind it (NO_ACCESS_SERVICE): always allowed, nothing sent.
// - need() is asked at the two places everything passes: chat.create and chat.send. Nothing else is stopped.
export type AccessDesk = {
  view(): AccessView
  need(): void
  start(): () => void
  signIn(): Promise<void>
  cancel(): void
  signOut(): void
  check(): Promise<void>
  request(): Promise<void>
  open(page: AccessPage): void
  feedback(f: Feedback): Promise<void>
  sendFailures(): Promise<void>
}
export const NO_ACCESS_SERVICE: AccessDesk = {
  view: () => ({ on: false }), need: () => {}, start: () => () => {}, signIn: async () => {}, cancel: () => {}, signOut: () => {}, check: async () => {}, request: async () => {}, open: () => {}, sendFailures: async () => {}, feedback: async () => { throw new Error('This copy was built without the account service, so it cannot send feedback.') }
}

export type DeskParts = {
  keeper: AccessKeeper
  waitForBrowser: () => Promise<SignInWait>
  whoSignedIn: (refreshToken: string) => Promise<SignedIn>
  requestAccess: (who: SignedIn) => Promise<void>
  sendFeedback: (who: SignedIn, f: Feedback) => Promise<void>
  openUrl: (url: string) => void
  openUpdate: () => void
  counts: () => DayCounts[]
  failures: () => FailuresView
  sendFailures: (who: SignedIn) => Promise<void>
  usage: () => Usage
  changed: () => void
}

export function accessDesk(p: DeskParts): AccessDesk {
  let waiting: SignInWait | null = null
  let opening = false
  let signInProblem: string | null = null
  let requested = false
  const show = (): void => p.changed()
  const policy = (): { payUrl: string | null; contributeUrl: string | null } | null => { const s = p.keeper.standing(); return 'policy' in s ? s.policy : null }
  // Failure reports go with a check and a minute after something broke. Not signed in: they wait.
  // Fallback: one that does not get through is only logged, stays, and goes next time. Nothing else depends on it.
  const sendFailures = async (): Promise<void> => {
    const who = p.keeper.who()
    if (!who) return
    try { await p.sendFailures(who) } catch (e) { console.warn('failure reports wait for the next check:', (e as Error).message) }
    show()
  }
  return {
    sendFailures,
    view() {
      const s = p.keeper.standing()
      const known = 'policy' in s ? s : null
      return {
        on: true, state: s.state, email: 'email' in s ? s.email : null, message: known?.policy.message ?? '', price: known?.policy.price ?? '', notice: known?.notice ?? null,
        releaseNotes: known?.policy.releaseNotes ?? '', canPay: !!known?.policy.payUrl, canContribute: !!known?.policy.contributeUrl, requested, counts: p.counts(), usage: p.usage(), failures: p.failures(),
        checkedAt: known?.checkedAt ?? null, problem: 'problem' in s ? s.problem : null, signingIn: !!waiting, signInProblem
      }
    },
    need() {
      const { state } = p.keeper.standing()
      if (state !== 'ok') throw new Error(refusal(state))
    },
    // Checks now and then every few hours, for as long as the app runs.
    start() {
      const both = (): void => void p.keeper.check().then(sendFailures)
      both()
      const timer = setInterval(both, CHECK_EVERY_MS)
      return () => clearInterval(timer)
    },
    async signIn() {
      if (waiting || opening) return
      opening = true
      signInProblem = null
      let mine: SignInWait | null = null
      try {
        waiting = mine = await p.waitForBrowser()
        show()
        p.openUrl(mine.url)
        const token = await mine.token
        if (token) await p.keeper.signedIn(await p.whoSignedIn(token))
      } catch (e) {
        signInProblem = (e as Error).message
      } finally {
        opening = false
        if (waiting === mine) waiting = null
      }
      show()
    },
    cancel() { waiting?.stop() },
    signOut() { requested = false; p.keeper.signOut() },
    check: () => p.keeper.check(),
    async request() {
      const who = p.keeper.who()
      if (!who) throw new Error(refusal('sign-in'))
      await p.requestAccess(who)
      requested = true
      show()
    },
    // Also while something stops you: that is when people have something to say.
    async feedback(f) {
      const who = p.keeper.who()
      if (!who) throw new Error(refusal('sign-in'))
      await p.sendFeedback(who, f)
    },
    // The window names a page, never an address.
    open(page) {
      if (page === 'update') return p.openUpdate()
      const url = page === 'sign-in' ? waiting?.url : page === 'pay' ? policy()?.payUrl : policy()?.contributeUrl
      if (!url) throw new Error('there is no page to open')
      p.openUrl(url)
    }
  }
}
