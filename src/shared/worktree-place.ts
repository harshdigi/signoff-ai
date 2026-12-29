// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Where the app puts the worktrees it makes, and how it knows them later.
// - New: <parent of the main checkout>/worktrees/<repo>/<branch slug>, outside every checkout.
// - Old: <repo>/.claude/worktrees/<branch>. Still recognised; never moved.
// Plain strings, no node modules: the renderer uses these too.
const OLD_PLACE = '/.claude/worktrees/'
const NEW_PLACE = /(?:^|\/)worktrees\/([^/]+)\/[^/]+\/?$/

export const branchSlug = (branch: string): string => branch.replace(/\//g, '-')

// mainRoot: the main checkout, never a worktree (a worktree's parent is not where its siblings live).
export function worktreePlace(mainRoot: string, branch: string): string {
  const root = mainRoot.replace(/\/+$/, '')
  const cut = root.lastIndexOf('/')
  return `${root.slice(0, cut)}/worktrees/${root.slice(cut + 1)}/${branchSlug(branch)}`
}

export const isAppWorktree = (path: string): boolean => path.includes(OLD_PLACE) || NEW_PLACE.test(path)

// The main checkout a worktree at one of these places belongs to (worktreePlace, the other way); null: any other folder.
export function mainRootOf(path: string): string | null {
  const old = path.indexOf(OLD_PLACE)
  if (old >= 0) return path.slice(0, old)
  const m = NEW_PLACE.exec(path)
  return m ? `${path.slice(0, m.index)}/${m[1]}` : null
}

// "api-service ⎇ worktree" for a worktree the app made; null for any other folder.
export function worktreeLabel(path: string): string | null {
  const old = path.indexOf(OLD_PLACE)
  const repo = old >= 0 ? path.slice(0, old).split('/').pop() : NEW_PLACE.exec(path)?.[1]
  return repo ? `${repo} ⎇ worktree` : null
}
