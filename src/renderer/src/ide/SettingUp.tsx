// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'

// Not shown for a start that takes less than this: a line that only flashes says nothing.
const SHOW_AFTER_MS = 700

// What the app is waiting for just after it opens (shared/setting-up.ts).
export function SettingUp({ text }: { text: string | null }): React.JSX.Element | null {
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), SHOW_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  return text && waited ? <span className="setting-up" role="status"><span className="spinner" aria-hidden="true" />{text}</span> : null
}
