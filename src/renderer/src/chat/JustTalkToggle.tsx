// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import { PLAIN } from '../../../shared/plain-words'
import { errText } from '../ide/types'
import { Icon } from '../ide/icons'
import { JUST_TALK_SAYS } from './just-talk'

// Just talk for now (SIGNOFF-35 Discuss, renamed in SIGNOFF-60): a small chip in the chat box's row of controls.
// - On: the session talks it through in the chat. It changes no files and posts no questions or changes to review.
// - Off: as usual. New sessions start with the default from Settings (off unless changed there).
// - A whole line with a sentence took too much room: the chip is the name alone; the sentence is its tooltip (just-talk.ts).
//   On, the chip turns blue (Claude's colour) with a tick, so the mode is seen without reading.
export default function JustTalkToggle({ session }: { session: string | null }): React.JSX.Element | null {
  const [on, setOn] = useState<boolean | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!session) return
    let gone = false
    const read = (): void => { window.api.autonomy.get(session).then((i: { discuss: boolean }) => { if (!gone) setOn(i.discuss) }, (e: unknown) => { if (!gone) setErr(errText(e)) }) }
    read()
    window.addEventListener('autonomy-changed', read)
    return () => { gone = true; window.removeEventListener('autonomy-changed', read) }
  }, [session])
  if (!session || on === null) return err ? <span className="err" title={err}>{PLAIN.justTalk}: not read</span> : null
  const pick = (next: boolean): void => {
    setErr(null)
    window.api.autonomy.discuss(session, next).then(() => { setOn(next); window.dispatchEvent(new Event('autonomy-changed')) }, (e: unknown) => setErr(errText(e)))
  }
  return (
    <>
      <button type="button" role="switch" aria-checked={on} className={'just-talk' + (on ? ' on' : '')} title={on ? JUST_TALK_SAYS.on : JUST_TALK_SAYS.off} onClick={() => pick(!on)}>
        <Icon name={on ? 'check' : 'chat'} />{PLAIN.justTalk}
      </button>
      {err && <span className="err" title={err}>not changed</span>}
    </>
  )
}
