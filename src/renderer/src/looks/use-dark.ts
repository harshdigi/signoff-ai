// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useSyncExternalStore } from 'react'

// Whether the window is in dark mode now (it follows the system), kept current.
const query = (): MediaQueryList => matchMedia('(prefers-color-scheme: dark)')
const subscribe = (changed: () => void): (() => void) => {
  const m = query()
  m.addEventListener('change', changed)
  return () => m.removeEventListener('change', changed)
}
export const useDarkScheme = (): boolean => useSyncExternalStore(subscribe, () => query().matches)
