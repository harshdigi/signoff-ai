// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { readCatalog } from '../catalog'
import { protocolLaunch } from '../protocol'
import { DEFAULTS } from '../settings'
import { forgetSkillDirs, repoRoot, skillDirs, trustedIn } from '../skilldirs'

const skill = (dir: string, name: string): void => {
  mkdirSync(join(dir, '.claude/skills', name), { recursive: true })
  writeFileSync(join(dir, '.claude/skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} skill\n---\n`)
}

// home/Project/.claude (parent above the repos), home/Project/{svc, svc-copy, web/packages/ui}, svc/node_modules/x/.claude
const all = (): boolean => true // these tests are about which folders are found, not trust

function tree(): { home: string; project: string } {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'home-')))
  const project = join(home, 'Project')
  skill(home, 'personal')                              // ~/.claude: loads anyway, never added
  skill(project, 'workspace-skill')
  skill(join(project, 'svc'), 'start-ticket')
  skill(join(project, 'svc-copy'), 'start-ticket')     // same skills as svc: a copy
  skill(join(project, 'web/packages/ui'), 'ui-review') // depth 3
  skill(join(project, 'svc/node_modules/x'), 'junk')
  skill(join(project, 'svc/.claude/worktrees/abc-1'), 'start-ticket')
  skill(join(project, 'a/b/c/d'), 'too-deep')          // depth 4
  return { home, project }
}

describe('nearby skill folders', () => {
  it('from the folder above the repos: every child repo, copies skipped, junk and deep folders ignored', () => {
    const { home, project } = tree()
    expect(skillDirs(project, home, all)).toEqual({
      dirs: [join(project, 'svc'), join(project, 'web/packages/ui')],
      skipped: [{ dir: join(project, 'svc-copy'), sameAs: join(project, 'svc') }], untrusted: []
    })
  })

  it('from inside a repo: the parent folder above the repo root, but not home', () => {
    const { home, project } = tree()
    const svc = join(project, 'svc')
    execFileSync('git', ['init', '-q'], { cwd: svc })
    mkdirSync(join(svc, 'app'))
    expect(skillDirs(join(svc, 'app'), home, all).dirs).toEqual([project])
  })

  it('goes on the claude command line, and into the skills list with the folder name', () => {
    const { home, project } = tree()
    const { dirs } = skillDirs(project, home, all)
    const l = protocolLaunch({ resources: join(__dirname, '../../../resources'), db: 'd', settings: DEFAULTS, promptFile: join(project, 'session-prompt.md'), addDirs: dirs })
    // After them: the status line setting (protocol.test.ts).
    expect(l.args.slice(4, 8)).toEqual(['--add-dir', join(project, 'svc'), '--add-dir', join(project, 'web/packages/ui')])
    expect(readCatalog(project, home, dirs).map((c) => [c.name, c.source])).toEqual([
      ['personal', 'user'], ['start-ticket', 'svc'], ['ui-review', 'ui'], ['workspace-skill', 'project']
    ])
  })
})

describe('copies', () => {
  it('keeps the most complete copy of a repo and skips older copies with fewer skills', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'home-')))
    const project = join(home, 'Project')
    skill(join(project, 'old-clone'), 'clean-design')
    skill(join(project, 'service'), 'clean-design')
    skill(join(project, 'service'), 'start-ticket')
    skill(join(project, 'other'), 'add-kong-route')
    expect(skillDirs(project, home, all)).toEqual({
      dirs: [join(project, 'other'), join(project, 'service')],
      skipped: [{ dir: join(project, 'old-clone'), sameAs: join(project, 'service') }], untrusted: []
    })
  })

  it('leaves out folders Claude Code has not trusted, and says which (SIGNOFF-48-TRUST)', () => {
    const { home, project } = tree()
    const r = skillDirs(project, home, (d) => !d.endsWith('svc'))
    expect(r.untrusted.map((d) => d.slice(project.length))).toEqual(['/svc'])
    expect(r.dirs.some((d) => d.endsWith('/svc'))).toBe(false)
  })

  it('trust comes from ~/.claude.json: the folder itself or its repo root; no file trusts nothing', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'home-')))
    const repo = join(home, 'repo')
    mkdirSync(join(repo, 'sub'), { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: repo })
    expect(trustedIn(home)(repo)).toBe(false)
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [repo]: { hasTrustDialogAccepted: true }, [join(home, 'other')]: { hasTrustDialogAccepted: false } } }))
    const t = trustedIn(home)
    expect([t(repo), t(join(repo, 'sub')), t(join(home, 'other')), t(join(home, 'nowhere'))]).toEqual([true, true, false, false])
  })
})

// SIGNOFF-60: one sync `git rev-parse` ran per folder found (32 for one real folder, half a second each start).
describe('without git', () => {
  const toplevel = (dir: string): string | null => {
    try {
      return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    } catch {
      return null
    }
  }

  it('finds the repo root as git does: root, subfolder, worktree, through a symlink, a stray .git folder, no repo', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'roots-')))
    const repo = join(base, 'repo')
    mkdirSync(join(repo, 'app/models'), { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: repo })
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: repo })
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'side', join(base, 'side')], { cwd: repo })
    mkdirSync(join(base, 'side/lib'))
    symlinkSync(repo, join(base, 'link'))
    mkdirSync(join(repo, 'app/stray/.git'), { recursive: true }) // not a repo: no HEAD
    mkdirSync(join(base, 'plain/deep'), { recursive: true })
    const dirs = [repo, join(repo, 'app/models'), join(base, 'side'), join(base, 'side/lib'), join(base, 'link/app'), join(repo, 'app/stray'), join(base, 'plain/deep')]
    expect(dirs.map(repoRoot)).toEqual(dirs.map(toplevel))
    expect(dirs.map(repoRoot)).toEqual([repo, repo, join(base, 'side'), join(base, 'side'), repo, repo, null])
  })

  it('starts no git process', () => {
    const { home, project } = tree()
    execFileSync('git', ['init', '-q'], { cwd: join(project, 'svc') })
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [join(project, 'svc')]: { hasTrustDialogAccepted: true } } }))
    const bin = join(home, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'git'), `#!/bin/sh\ntouch '${join(home, 'git-ran')}'\n`)
    chmodSync(join(bin, 'git'), 0o755)
    const path = process.env.PATH
    process.env.PATH = `${bin}:${path}`
    try {
      expect(skillDirs(join(project, 'svc'), home).untrusted).toEqual([project])
      expect(skillDirs(project, home).dirs).toEqual([join(project, 'svc')])
    } finally {
      process.env.PATH = path
    }
    expect(existsSync(join(home, 'git-ran'))).toBe(false)
  })

  it('keeps the answer for a folder until a repo changes or the trust list does', () => {
    const { home, project } = tree()
    const trustFile = join(home, '.claude.json')
    const trust = (dirs: string[], at: number): void => {
      writeFileSync(trustFile, JSON.stringify({ projects: Object.fromEntries(dirs.map((d) => [d, { hasTrustDialogAccepted: true }])) }))
      utimesSync(trustFile, at, at)
    }
    trust([join(project, 'svc')], 1_000)
    const first = skillDirs(project, home)
    expect(first.dirs).toEqual([join(project, 'svc')])
    skill(join(project, 'new-repo'), 'brand-new')
    expect(skillDirs(project, home)).toBe(first) // kept: the new folder is not looked for
    trust([join(project, 'svc'), join(project, 'new-repo')], 2_000)
    expect(skillDirs(project, home).dirs).toEqual([join(project, 'new-repo'), join(project, 'svc')]) // trusted a moment ago: shows at once
    skill(join(project, 'web/packages/ui'), 'second')
    trust([join(project, 'svc'), join(project, 'new-repo'), join(project, 'web/packages/ui')], 2_000) // same time: still kept
    expect(skillDirs(project, home).dirs).toEqual([join(project, 'new-repo'), join(project, 'svc')])
    forgetSkillDirs() // what the repo watch calls
    expect(skillDirs(project, home).dirs).toEqual([join(project, 'new-repo'), join(project, 'svc'), join(project, 'web/packages/ui')])
  })
})
