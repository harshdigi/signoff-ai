// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { touchSession } from '../../shared/board'
import { openStore, type Store } from '../store'

// A team on a temp git repo, as teams.ts leaves it: a lead in the main checkout, an implementer in its own worktree
// on a branch cut from the lead's, and a reviewer in the lead's folder. Made-up shop content only.
export type TeamRepo = { dir: string; repo: string; worktree: string; db: Store; git(cwd: string, ...args: string[]): string; commit(file: string, text: string): string }
const ME = ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', '-c', 'commit.gpgsign=false']

export function teamRepo(): TeamRepo {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gate-')))
  const repo = join(dir, 'shop_service')
  const worktree = join(dir, 'worktrees', 'shop_service', 'ABC-12-cards-api')
  const git = (cwd: string, ...args: string[]): string => execFileSync('git', [...ME, ...args], { cwd, encoding: 'utf8' }).trim()
  mkdirSync(join(repo, 'app'), { recursive: true })
  writeFileSync(join(repo, 'app', 'order.rb'), 'class Order\n  def total\n    1\n  end\nend\n')
  git(repo, 'init', '-q')
  git(repo, 'symbolic-ref', 'HEAD', 'refs/heads/ABC-12-cards')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'first')
  mkdirSync(join(dir, 'worktrees', 'shop_service'), { recursive: true })
  git(repo, 'worktree', 'add', '-q', '-b', 'ABC-12-cards-api', worktree, 'ABC-12-cards')
  const db = openStore(join(dir, 'board.db'))
  touchSession(db, 'lead', { cwd: repo, title: 'Gift cards', via: 'chat', branch: 'ABC-12-cards', ticket: 'ABC-12' })
  db.prepare("UPDATE sessions SET workflow = 'implement-review' WHERE id = 'lead'").run()
  touchSession(db, 'imp', { cwd: worktree, title: 'API', via: 'chat', branch: 'ABC-12-cards-api', ticket: 'ABC-12' })
  db.prepare("UPDATE sessions SET parent_id = 'lead', role = 'implementer', base_branch = 'ABC-12-cards' WHERE id = 'imp'").run()
  touchSession(db, 'rev', { cwd: repo, title: 'reviewer', via: 'chat', branch: 'ABC-12-cards', ticket: 'ABC-12' })
  db.prepare("UPDATE sessions SET parent_id = 'lead', role = 'reviewer' WHERE id = 'rev'").run()
  // A change in the implementer's worktree, committed there. Returns the new commit.
  const commit = (file: string, text: string): string => {
    mkdirSync(join(worktree, file, '..'), { recursive: true })
    writeFileSync(join(worktree, file), text)
    git(worktree, 'add', '.')
    git(worktree, 'commit', '-q', '-m', `change ${file}`)
    return git(worktree, 'rev-parse', 'HEAD')
  }
  return { dir, repo, worktree, db, git, commit }
}
