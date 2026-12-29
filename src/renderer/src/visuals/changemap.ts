// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { diffCounts, type ChangedFile } from '../../../shared/visual-blocks'
import type { ReviewFiles } from './scope'

// A change map's files in groups. Pure, so tested.
export type FileGroup = { area: string; files: ChangedFile[]; added: number; removed: number }

// A file's area when the block names none: its first two folders (app/services), or "top level".
export const areaOf = (path: string): string => path.split('/').slice(0, -1).slice(0, 2).join('/') || 'top level'

// Groups in the order their first file was given; files keep their order.
export function groupFiles(files: ChangedFile[]): FileGroup[] {
  const groups = new Map<string, FileGroup>()
  for (const f of files) {
    const area = f.area ?? areaOf(f.path)
    const g = groups.get(area) ?? { area, files: [], added: 0, removed: 0 }
    g.files.push(f)
    g.added += f.added
    g.removed += f.removed
    groups.set(area, g)
  }
  return [...groups.values()]
}

// "from": "review": each file of the review with its added and removed lines counted from its diff.
export const reviewFiles = (r: ReviewFiles): ChangedFile[] => r.changes.map((c) => ({ path: c.file, ...diffCounts(c.diff) }))
