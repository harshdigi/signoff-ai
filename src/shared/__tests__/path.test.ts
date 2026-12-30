// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { readdirSync, readFileSync, statSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { dirname, forExplorer, homedir, join, realpathSync, relative, resolve, slashed, tmpdir } from '../path'

describe('paths, one spelling on every system (SIGNOFF-75)', () => {
  it('no path carries a backslash on Windows; elsewhere they are Node\'s own', () => {
    const here = resolve(__dirname)
    for (const p of [here, join(here, 'a', '..', 'b'), dirname(join(here, 'x')), relative(here, join(here, 'a/b')), homedir(), tmpdir(), realpathSync(here), realpathSync.native(here)]) expect(p).not.toContain('\\')
    expect(relative(here, join(here, 'a/b'))).toBe('a/b')
    expect([slashed('C:\\work\\api', true), slashed('a\\b', false), forExplorer('C:/work', true), forExplorer('/a/b', false)]).toEqual(['C:/work/api', 'a\\b', 'C:\\work', '/a/b'])
  })

  // A path from Node itself has the other spelling on Windows, and comparing the two is how worktrees, trust and looks broke.
  it('the app and its tests take paths from here, never from Node itself', () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.ts$/.test(n) ? [p] : [] })
    const src = join(__dirname, '../..')
    const own = join(src, 'shared/path.ts')
    const wrong = ['main', 'cli', 'shared', 'preload'].flatMap((d) => files(join(src, d))).filter((f) => f !== own).filter((f) => {
      const text = readFileSync(f, 'utf8')
      return /^import [^\n]* from '(?:node:)?path(?:\/\w+)?'/m.test(text) || /^import \{[^}]*\brealpathSync\b[^}]*\} from '(?:node:)?fs'/m.test(text) || /^import \{[^}]*\b(?:homedir|tmpdir)\b[^}]*\} from '(?:node:)?os'/m.test(text)
    })
    expect(wrong.map((f) => relative(src, f))).toEqual([])
  })
})
