// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { keyText } from '../../../shared/key-text'

// The system the app runs on, as the page needs it. Read when asked, so a module can be loaded without a window (tests).
export const onMac = (): boolean => window.api.platform === 'darwin'
export const onWindows = (): boolean => window.api.platform === 'win32'
export const keys = (text: string): string => keyText(text, window.api.platform)
