// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeCode } from '../code-search'
import { runGit } from '../git-run'
import { RepoWatch } from '../repo-watch'
import { WINDOWS } from './any-system'

// SIGNOFF-59 step 4: Save from the file view (IPC code:write).
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
let folder = ''
let repo = ''
let w: RepoWatch | null = null
beforeEach(async () => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'code-write-')))
  repo = join(folder, 'app')
  mkdirSync(join(repo, 'lib'), { recursive: true })
  await runGit(repo, ['init', '-q'])
  writeFileSync(join(repo, 'lib/a.rb'), 'old\n')
  chmodSync(join(repo, 'lib/a.rb'), 0o755)
  await runGit(repo, ['add', '.'])
  await runGit(repo, ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'start'])
})
afterEach(() => {
  w?.close()
  w = null
  rmSync(folder, { recursive: true, force: true })
})

describe('code:write', () => {
  it('writes the text atomically, keeps the mode, leaves no temp file, and git sees the edit', async () => {
    await writeCode(folder, repo, 'lib/a.rb', 'new\n')
    expect(readFileSync(join(repo, 'lib/a.rb'), 'utf8')).toBe('new\n')
    if (!WINDOWS) expect(statSync(join(repo, 'lib/a.rb')).mode & 0o777).toBe(0o755) // Windows keeps rights another way
    expect(readdirSync(join(repo, 'lib'))).toEqual(['a.rb'])
    expect(await runGit(repo, ['status', '--porcelain'])).toBe(' M lib/a.rb\n')
  })

  it('refuses paths outside the open folder’s repos, through a symlink too, and files that do not exist', async () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'outside-')))
    writeFileSync(join(outside, 'x.txt'), 'keep')
    symlinkSync(join(outside, 'x.txt'), join(repo, 'link.txt'))
    await expect(writeCode(folder, outside, 'x.txt', 'bad')).rejects.toThrow(`not a repo of the open folder: ${outside}`)
    await expect(writeCode(folder, repo, '../../x.txt', 'bad')).rejects.toThrow()
    await expect(writeCode(folder, repo, 'link.txt', 'bad')).rejects.toThrow('outside the repo: link.txt')
    await expect(writeCode(folder, repo, 'lib/none.rb', 'x')).rejects.toThrow('ENOENT')
    expect(readFileSync(join(outside, 'x.txt'), 'utf8')).toBe('keep')
    rmSync(outside, { recursive: true, force: true })
  })

  it('refuses a binary file, binary text and text over 2 MB', async () => {
    writeFileSync(join(repo, 'b.bin'), Buffer.from([1, 0, 2]))
    await expect(writeCode(folder, repo, 'b.bin', 'x')).rejects.toThrow('b.bin is a binary file')
    await expect(writeCode(folder, repo, 'lib/a.rb', 'a\u0000b')).rejects.toThrow('lib/a.rb: the text has a NUL character; not saved')
    await expect(writeCode(folder, repo, 'lib/a.rb', 'x'.repeat(2 * 1024 * 1024 + 1))).rejects.toThrow('lib/a.rb would be larger than 2 MB; not saved')
    expect(readFileSync(join(repo, 'lib/a.rb'), 'utf8')).toBe('old\n')
  })

  it('the repo watch behind Changes reports a save', async () => {
    const seen: string[] = []
    w = new RepoWatch((root) => seen.push(root), 300)
    w.set([repo])
    await wait(600) // FSEvents needs a moment
    seen.length = 0
    await writeCode(folder, repo, 'lib/a.rb', 'saved\n')
    await wait(900)
    expect(seen).toEqual([repo])
  })
})
