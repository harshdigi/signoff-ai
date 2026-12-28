// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useState } from 'react'
import type { DeveloperState } from '../../../shared/developer-state'
import { DEVELOPER_UNREAD, readDeveloperState } from './developer-mode'

// Developer tools for a component: add-on views, Customize Signoff, Settings → Advanced (developer-mode.ts).
// - Off until read, and off when the call fails.
// - Read again after any settings save, and after the switch itself was asked to change (developerChanged).
const CHANGED = 'settings-saved'
export const developerChanged = (): void => void window.dispatchEvent(new Event(CHANGED))

export function useDeveloperMode(): DeveloperState & { reload: () => void } {
  const [state, setState] = useState<DeveloperState>(DEVELOPER_UNREAD)
  const reload = useCallback(() => {
    void window.api.developer.state().then((s) => setState(readDeveloperState(s)), () => setState(DEVELOPER_UNREAD))
  }, [])
  useEffect(() => {
    reload()
    window.addEventListener(CHANGED, reload)
    return () => window.removeEventListener(CHANGED, reload)
  }, [reload])
  return { ...state, reload }
}
