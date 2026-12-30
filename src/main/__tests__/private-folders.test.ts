// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdirSync, writeFileSync } from 'fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dirname, join, resolve } from '../../shared/path'
import { reposIn } from '../code-search'
import { findFlowDocs, reposNear } from '../flows'
import { folderAnswered, isPersonalFolder, needProjectFolder } from '../private-folders'
import { skillDirs } from '../skilldirs'
import { runRoots } from '../tasks'
import { folderFor } from './any-system'

// A home folder with a repo beside the personal folders, and one inside each of two of them.
function homeWithRepos(): string {
  const home = folderFor('home-')
  for (const repo of ['shop', 'Documents/notes', 'Music']) {
    mkdirSync(join(home, repo, '.git'), { recursive: true })
    mkdirSync(join(home, repo, '.claude/skills/x'), { recursive: true })
    writeFileSync(join(home, repo, '.claude/skills/x/SKILL.md'), `---\nname: ${repo}\n---\n`)
    writeFileSync(join(home, repo, 'package.json'), '{}')
  }
  return home
}

describe('your personal folders are not looked into', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('names them in your home folder only', () => {
    expect(['Music', 'Library', 'Documents'].map((n) => isPersonalFolder(join('/home/me', n), '/home/me'))).toEqual([true, true, true])
    expect([isPersonalFolder('/home/me/code', '/home/me'), isPersonalFolder('/home/me/code/Music', '/home/me'), isPersonalFolder('/home/me/Documents/shop', '/home/me')]).toEqual([false, false, false])
  })

  it('skills, repos and tasks: the home folder shows only the repo beside them', async () => {
    const home = homeWithRepos()
    vi.stubEnv('HOME', home)
    vi.stubEnv('USERPROFILE', home)
    expect(skillDirs(home, home, () => true).dirs).toEqual([join(home, 'shop')])
    expect(await reposIn(home)).toEqual([join(home, 'shop')])
    expect(reposNear(join(home, 'Claude Docs'))).toEqual([join(home, 'shop')])
    expect(runRoots(home)).toEqual([join(home, 'shop')])
    expect(findFlowDocs(home)).toBeNull()
  })

  it('a folder inside Documents is looked into once you open it there', () => {
    const home = homeWithRepos()
    expect(skillDirs(join(home, 'Documents'), home, () => true).dirs).toEqual([join(home, 'Documents/notes')])
  })
})

describe('opening a folder', () => {
  it('refuses the home folder and the folders above it, and takes any folder inside it', () => {
    const home = folderFor('home-')
    // The root of the drive your home folder is on: on Windows a bare '/' can be another drive.
    for (const dir of [home, dirname(home), resolve(home, '/')]) expect(() => needProjectFolder(dir, home)).toThrow('That folder holds all your files. Open one project folder inside it.')
    for (const dir of [join(home, 'shop'), join(home, 'Documents')]) expect(() => needProjectFolder(dir, home)).not.toThrow()
  })

  it('the app goes on while the system waits for your answer about it', async () => {
    let answer = (): void => {}
    let done = false
    const waiting = folderAnswered('/x', () => new Promise<void>((r) => { answer = r })).then(() => { done = true })
    await new Promise((r) => setTimeout(r, 5))
    expect(done).toBe(false)
    answer()
    await waiting
    expect(done).toBe(true)
  })

  it('says it when you said no, and passes any other failure on', async () => {
    const failing = (code: string) => (): Promise<never> => Promise.reject(Object.assign(new Error(code), { code }))
    await expect(folderAnswered('/x', failing('EPERM'))).rejects.toThrow('Signoff AI may not read /x.')
    await expect(folderAnswered('/x', failing('ENOENT'))).rejects.toThrow('ENOENT')
  })
})
