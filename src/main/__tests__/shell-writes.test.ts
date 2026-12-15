// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { stripHeredocs, writtenDirs } from '../shell-writes'

// SIGNOFF-50: which folders a shell command really writes into, for Files changed.
const H = '/home/me'
const dirs = (cmd: string): string[] => writtenDirs(cmd, H)

describe('writtenDirs', () => {
  it('reads with output thrown away or sent to temp files count nowhere (the commands that made review sessions noisy)', () => {
    expect([
      dirs('cd ~/Documents/Project/shop_service; signoff register --ticket ABC-1 >/dev/null 2>&1; gh pr view 12 --json reviews'),
      dirs('cd /work/svc && git status -sb | head -5 && git log --oneline -1 origin/x 2>/dev/null'),
      dirs('S=/private/tmp/claude-501/p/scratchpad && cd /work/svc && gh pr diff 5968 > $S/pr.diff && git fetch -q origin'),
      dirs('cd /work/svc; git diff origin/main > /tmp/x.diff; rm /tmp/x.diff'),
      dirs("cd /work/svc && python3 - <<'PY'\nx = {a => b}\nopen('out.txt', 'w') > y\nPY"),
      dirs('cd /work/svc && rm -rf /private/tmp/claude-501/scratch/r1')
    ]).toEqual([[], [], [], [], [], []])
  })

  it('git commands that change a repo count it, in the folder from -C or the last cd', () => {
    expect([
      dirs('cd /work/checkout-abc-1 && patch -p1 < x.diff'),
      dirs('git -C "/work/other repo" apply p.diff; git commit -m x'),
      dirs('cd /work/svc && git add -A && git commit -q -m "x"'),
      dirs('cd /work/svc && git stash pop'),
      dirs('cd /work/svc && git cherry-pick -n abc123')
    ]).toEqual([['/work/checkout-abc-1'], ['/work/other repo'], ['/work/svc'], ['/work/svc'], ['/work/svc']])
  })

  it('git worktree add counts the new worktree, not the repo it is made from', () => {
    expect(dirs('cd /work/svc && git worktree add -q -b ABC-1 ../svc-ABC-1 origin/main')).toEqual(['/work/svc/../svc-ABC-1'])
    expect(dirs('git worktree add -b ABC-1 ~/wt/abc-1 origin/main')).toEqual([`${H}/wt/abc-1`])
  })

  it('file writes count the folder written into: rm, cp and mv targets, sed -i, tee and redirects', () => {
    expect([
      dirs('rm /work/svc/app/old.rb'),
      dirs('cp /tmp/new.rb /work/svc/app/models/a.rb'),
      dirs('cd /work/svc && mv a.rb lib/b.rb'),
      dirs("sed -i '' 's/a/b/' /work/svc/config/x.yml"),
      dirs('echo x | tee /work/svc/notes.md'),
      dirs('cd /work/svc && echo hi >> CHANGELOG.md'),
      dirs('cp /work/svc/a.rb /tmp/copy.rb')
    ]).toEqual([['/work/svc/app'], ['/work/svc/app/models'], ['/work/svc/lib'], ['/work/svc/config'], ['/work/svc'], ['/work/svc'], []])
  })

  it('a path made from a variable, a glob or a relative path without a known folder is not guessed', () => {
    expect([dirs('cd $HOME/x && patch -p1 < y.diff'), dirs('cd relative/dir && git apply z.diff'), dirs('rm /work/svc/*.log'), dirs('git commit -m x')])
      .toEqual([[], [], [], []])
  })
})

describe('stripHeredocs', () => {
  it('drops heredoc bodies, quoted or not, and keeps what follows', () => {
    expect(stripHeredocs("cat > f <<'EOF'\nrm -rf /\nEOF\necho done\npython3 - <<PY\nx > y\nPY")).toBe("cat > f <<'EOF'\necho done\npython3 - <<PY")
  })
})
