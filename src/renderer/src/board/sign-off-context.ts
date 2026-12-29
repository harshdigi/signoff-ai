// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createContext, useContext } from 'react'

// The setting confirmBeforeSignOff, handed to every card (App.tsx provides it from Settings).
// No provider: false, which is today's one click on an option.
export const SignOffContext = createContext(false)
export const useConfirmBeforeSignOff = (): boolean => useContext(SignOffContext)
