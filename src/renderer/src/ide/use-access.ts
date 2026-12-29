// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import type { AccessView } from '../../../shared/access-view'

// What main says about access now, read again whenever it changes. null: not read yet.
export function useAccess(): AccessView | null {
  const [view, setView] = useState<AccessView | null>(null)
  useEffect(() => {
    const read = (): void => void window.api.access.view().then(setView)
    read()
    return window.api.access.onChanged(read)
  }, [])
  return view
}
