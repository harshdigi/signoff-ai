// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Back / forward through code you jumped around in (⌘[ / ⌘]), one history per window.
// - visit: you jump away from `from`; it goes on the back list and the forward list is cleared.
// - back / forward: the place to go to, with `current` kept on the other list.
export type Spot = { root: string; path: string; line: number }
export type NavHistory = { back: Spot[]; forward: Spot[] }

const MAX_SPOTS = 50
export const NO_HISTORY: NavHistory = { back: [], forward: [] }

const same = (a: Spot | undefined, b: Spot): boolean => !!a && a.root === b.root && a.path === b.path && a.line === b.line

export function visit(h: NavHistory, from: Spot): NavHistory {
  const back = same(h.back.at(-1), from) ? h.back : [...h.back, from].slice(-MAX_SPOTS)
  return { back, forward: [] }
}

export function back(h: NavHistory, current: Spot): { history: NavHistory; to: Spot } | null {
  const to = h.back.at(-1)
  return to ? { history: { back: h.back.slice(0, -1), forward: [...h.forward, current] }, to } : null
}

export function forward(h: NavHistory, current: Spot): { history: NavHistory; to: Spot } | null {
  const to = h.forward.at(-1)
  return to ? { history: { back: [...h.back, current], forward: h.forward.slice(0, -1) }, to } : null
}
