// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createContext, useContext } from 'react'
import { PLAIN, type PlainWords } from '../../../shared/plain-words'

// The words live in src/shared/plain-words.ts, so the main process's notices use them too.
export { PLAIN, type PlainWords }

// null in Pro: each component keeps its own words. App provides PLAIN in Simple.
export const PlainWordsContext = createContext<PlainWords | null>(null)
export const usePlainWords = (): PlainWords | null => useContext(PlainWordsContext)
