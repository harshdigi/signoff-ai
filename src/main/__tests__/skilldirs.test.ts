// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { readCatalog } from '../catalog'
import { protocolLaunch } from '../protocol'
import { DEFAULTS } from '../settings'
import { skillDirs, trustedIn } from '../skilldirs'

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
    const l = protocolLaunch({ resources: join(__dirname, '../../../resources'), cli: 'c', db: 'd', node: 'n', settings: DEFAULTS, promptFile: join(project, 'session-prompt.md'), addDirs: dirs })
    expect(l.args.slice(4)).toEqual(['--add-dir', join(project, 'svc'), '--add-dir', join(project, 'web/packages/ui')])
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
