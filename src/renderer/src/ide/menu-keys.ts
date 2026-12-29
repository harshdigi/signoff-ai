// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Where a key moves to in a list of n rows; at -1: no row has the keyboard yet. null: not a moving key, or no rows.
export function menuMove(key: string, at: number, n: number): number | null {
  if (!n) return null
  if (key === 'ArrowDown') return (at + 1) % n
  if (key === 'ArrowUp') return at <= 0 ? n - 1 : at - 1
  if (key === 'Home') return 0
  if (key === 'End') return n - 1
  return null
}
