// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Which sessions the Sessions list shows for the open folder.
type Listed = { id: string; cwd: string | null; parent_id: string | null; archived: boolean }

export const inFolder = (cwd: string | null, folder: string | null): boolean => !!cwd && !!folder && (cwd === folder || cwd.startsWith(folder + '/'))

// Sessions in this folder (or its worktrees), plus every session under one of them, wherever it runs: a team
// member's worktree can live under another checkout. Removed sessions are left out.
export function sessionsHere<T extends Listed>(sessions: T[], folder: string | null): T[] {
  const live = sessions.filter((s) => !s.archived)
  const ids = new Set(live.filter((s) => inFolder(s.cwd, folder)).map((s) => s.id))
  for (let added = true; added; ) {
    added = false
    for (const s of live) if (!ids.has(s.id) && s.parent_id && ids.has(s.parent_id)) { ids.add(s.id); added = true }
  }
  return live.filter((s) => ids.has(s.id))
}
