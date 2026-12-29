// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Where a comment on a visual block is pinned (SIGNOFF-61). Kept in a code comment's own columns (shared/comments.ts).
// Pure: the window reads anchors with it, the store writes them.
type Row = { root: string; path: string; code: string }
export const VISUAL_ROOT = 'visual:'
export type VisualAnchor = { visual: string; part: string; label: string; title: string }
export const visualAnchor = (c: Row): VisualAnchor | null => {
  if (c.root !== VISUAL_ROOT) return null
  try {
    const a = JSON.parse(c.code) as Partial<VisualAnchor>
    return { visual: c.path, part: String(a.part ?? ''), label: String(a.label ?? ''), title: String(a.title ?? '') }
  } catch {
    return { visual: c.path, part: '', label: '', title: '' } // an anchor that cannot be read: the comment stays on the visual as a whole
  }
}
