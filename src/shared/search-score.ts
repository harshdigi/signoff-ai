// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Map β search scoring, shared by the local search (renderer) and Ask Claude's prefilter (main).
// Exact 100, prefix 80, a word starting with it 60, inside 40, every word somewhere 20; else 0.
export function matchScore(text: string, query: string): number {
  const t = text.toLowerCase()
  const q = query.trim().toLowerCase()
  if (!q || !t) return 0
  if (t === q) return 100
  if (t.startsWith(q)) return 80
  if (new RegExp(`(^|[^a-z0-9])${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(t)) return 60
  if (t.includes(q)) return 40
  const words = q.split(/\s+/).filter(Boolean)
  return words.length > 1 && words.every((w) => t.includes(w)) ? 20 : 0
}
