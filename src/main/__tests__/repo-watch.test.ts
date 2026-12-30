// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { mkdirSync, writeFileSync } from 'fs'

import { afterEach, describe, expect, it } from 'vitest'
import { ignored, RepoWatch } from '../repo-watch'
import { clear, folderFor } from './any-system'

// SIGNOFF-39-PROCS/D4: git runs after a file change, not on a timer.
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
let dir = ''
let w: RepoWatch | null = null
afterEach(() => {
  w?.close()
  clear(dir)
})

describe('repo watch', () => {
  it('ignores node_modules and git churn, not edits or commits', () => {
    expect(['node_modules/x.js', 'web/node_modules', '.git/objects/ab/cd', '.git/logs/HEAD', '.git/index.lock', 'src/a.ts', '.git/HEAD', '.git/refs/heads/main', 'my_node_modules.ts'].map(ignored))
      .toEqual([true, true, true, true, true, false, false, false, false])
  })

  it('reports a burst of edits once, after they settle', async () => {
    dir = folderFor('rw-')
    const seen: string[] = []
    w = new RepoWatch((root) => seen.push(root), 300)
    w.set([dir])
    // FSEvents needs a moment, and can still report the folder's own creation late: start clean after it.
    await wait(600)
    seen.length = 0
    writeFileSync(join(dir, 'a.ts'), '1')
    writeFileSync(join(dir, 'b.ts'), '2')
    await wait(900)
    expect(seen).toEqual([dir])
  })

  it('says which paths changed, so only what they touch is read again', async () => {
    dir = folderFor('rw-')
    mkdirSync(join(dir, 'src'))
    const seen: (string[] | null)[] = []
    w = new RepoWatch((_root, files) => seen.push(files && files.filter((f) => f !== 'src').sort()), 300)
    w.set([dir])
    await wait(600)
    seen.length = 0
    writeFileSync(join(dir, 'src/a.ts'), '1')
    writeFileSync(join(dir, 'b.ts'), '2')
    await wait(900)
    expect(seen).toEqual([['b.ts', 'src/a.ts']]) // Windows also names the folder a file changed in
  })

  it('stops watching roots no longer listed', async () => {
    dir = folderFor('rw-')
    const seen: string[] = []
    w = new RepoWatch((root) => seen.push(root), 50)
    w.set([dir])
    expect(w.roots()).toEqual([dir])
    w.set([])
    expect(w.roots()).toEqual([])
    writeFileSync(join(dir, 'a.ts'), '1')
    await wait(300)
    expect(seen).toEqual([])
  })
})
