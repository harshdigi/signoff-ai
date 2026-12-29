// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Words that name something in code: Foo::Bar, Foo#bar, Foo.bar, CamelCaseNames, ALL_CAPS_CONSTANTS and
// snake_case_names (with an underscore). Plain words (`eu`, `true`, `OK`) do not.
// Used by code references in messages (ide/code-ref.ts) and by the file:line check of visual blocks (main/visual-refs.ts).
const QUALIFIED = /^[A-Z]\w*(?:::[A-Z]\w*)*(?:(?:::|#|\.)[A-Za-z_]\w*[?!]?)$/
const CAMEL = /^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+$/
const CONSTANT = /^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/
const SNAKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+[?!]?$/

export const looksLikeSymbol = (word: string): boolean => QUALIFIED.test(word) || CAMEL.test(word) || CONSTANT.test(word) || SNAKE.test(word)

// The symbols a label names ("RefundService#call picks the method" → ["RefundService#call"]).
export function symbolsIn(label: string): string[] {
  return [...new Set(label.split(/[\s(),;"'`[\]{}]+/).map((w) => w.replace(/[:.,]+$/, '')).filter(looksLikeSymbol))]
}
