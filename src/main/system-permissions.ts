// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AskedFirst } from '../shared/system-permissions'
import type { Settings } from './settings'

// The app's own question before macOS asks (SIGNOFF-76): what it is for, then Allow or Not now.
// - Until you press Allow, the app does nothing that would make macOS ask.
// - Not now: notifications are not offered again (Settings has them). Voice is asked again only when you use its button.
// - Windows and Linux have no such system question, so nothing is asked there.
type Kept = Pick<Settings, 'systemNotices' | 'voiceTyping'>
export class AskedFirstPermissions {
  constructor(private deps: {
    platform: NodeJS.Platform
    kept: () => Kept
    keep: (patch: Partial<Kept>) => void
    ask: (what: AskedFirst) => void   // shows the card in the window
    firstNotice: () => void           // a first notice: this is what makes macOS ask
  }) {}

  // Whether it may be used now. Not answered yet: the card asks, and this use is skipped.
  mayUse(what: AskedFirst): boolean {
    if (this.deps.platform !== 'darwin') return true
    const answer = this.deps.kept()[what === 'voice' ? 'voiceTyping' : 'systemNotices']
    if (answer === 'ask') this.deps.ask(what)
    return answer === 'yes'
  }

  answer(what: AskedFirst, allow: boolean): void {
    if (what === 'voice') return this.deps.keep({ voiceTyping: allow ? 'yes' : 'ask' })
    this.deps.keep({ systemNotices: allow ? 'yes' : 'no' })
    if (allow) this.deps.firstNotice()
  }
}
