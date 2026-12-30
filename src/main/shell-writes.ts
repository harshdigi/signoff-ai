// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname } from '../shared/path'
import { fromShell, isFullPath } from '../shared/system-paths'

// Folders a shell command writes into, for Files changed (SIGNOFF-50). A folder counts only when a write lands in it:
// - a git command that changes the repo (apply, commit, am, cherry-pick, add, mv, rm, restore, stash pop), in the
//   folder given by -C or the last `cd`;
// - `git worktree add <path>`: the new worktree only, not the repo it was made from;
// - `patch`: the current folder;
// - rm, cp and mv targets, sed -i and tee files, and > or >> redirects: the folder of the path written.
// Writes to /dev/null, temp folders (/tmp, /private/tmp, /var/folders, Windows' AppData/Local/Temp) and paths built from variables or globs
// do not count, nor does anything inside a heredoc body (inline scripts).
// Before this, any write-looking text anywhere in the command (`>/dev/null`, `rm` of a scratch file, `=>` in a heredoc)
// counted every folder the command cd'd into, so a session that only read a repo showed that repo's whole branch.

const TEMP = /^(\/dev\/|\/tmp\/|\/private\/tmp\/|\/private\/var\/folders\/|\/var\/folders\/|[a-z]:\/users\/[^/]+\/appdata\/local\/temp\/)/i
const GIT_WRITES = new Set(['apply', 'commit', 'am', 'cherry-pick', 'add', 'mv', 'rm', 'restore'])

// Drop heredoc bodies: from a line with <<WORD (or <<'WORD', <<"WORD", <<-WORD) up to the line that is just WORD.
export function stripHeredocs(cmd: string): string {
  const out: string[] = []
  let end: string | null = null
  for (const line of cmd.split('\n')) {
    if (end !== null) {
      if (line.trim() === end) end = null
      continue
    }
    out.push(line)
    const m = /<<-?\s*['"]?([A-Za-z_][\w]*)['"]?/.exec(line)
    if (m) end = m[1]
  }
  return out.join('\n')
}

// Words of one command, quotes removed; a word holding $, `, * or ? stays marked as unknowable.
function words(segment: string): string[] {
  return [...segment.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3])
}

const unknowable = (p: string): boolean => /[$*?`]/.test(p)

// An absolute (or ~) path made concrete, or null when it cannot be known here.
function absolute(given: string, cwd: string | null, home: string): string | null {
  const p = fromShell(given)
  if (!p || unknowable(p)) return null
  if (p.startsWith('~/')) return home + p.slice(1)
  if (isFullPath(p)) return p
  return cwd ? `${cwd}/${p}` : null
}

export function writtenDirs(command: string, home: string): string[] {
  const dirs = new Set<string>()
  let cwd: string | null = null
  const add = (dir: string | null): void => {
    if (dir && !TEMP.test(dir + '/')) dirs.add(dir.replace(/\/+$/, ''))
  }
  const fileAt = (p: string): void => {
    const a = absolute(p, cwd, home)
    if (a && !TEMP.test(a)) add(dirname(a))
  }
  // Split into simple commands; a pipe still runs in the same folder.
  for (const segment of stripHeredocs(command).split(/&&|\|\||;|\n|\|/)) {
    // Redirects first: `> path` or `>> path`, not 2>&1, &>, => or ->.
    for (const m of segment.matchAll(/(?:^|[^0-9&>=-])>{1,2}\s*("[^"]+"|'[^']+'|[^\s;&|)]+)/g)) {
      const target = m[1].replace(/^['"]|['"]$/g, '')
      if (!target.startsWith('&')) fileAt(target)
    }
    const w = words(segment.replace(/\d?>{1,2}\s*("[^"]+"|'[^']+'|[^\s;&|)]+)/g, ' '))
    while (w.length && /^\w+=/.test(w[0])) w.shift() // FOO=bar cmd
    const [cmd, ...args] = w
    if (!cmd) continue
    if (cmd === 'cd') {
      const to = args[0]
      cwd = to && !unknowable(to) ? absolute(to, cwd, home) : null
      continue
    }
    if (cmd === 'git') {
      let at = cwd
      let i = 0
      while (i < args.length && args[i].startsWith('-')) {
        if (args[i] === '-C') { at = absolute(args[i + 1] ?? '', cwd, home); i += 2 } else i += 1
      }
      const sub = args[i]
      const rest = args.slice(i + 1)
      if (sub === 'worktree' && rest[0] === 'add') {
        // git worktree add [-b name] [-f] [--detach] <path> [<commit>]: the first argument that is not an option or
        // an option's value is the new folder.
        const tail = rest.slice(1)
        for (let k = 0; k < tail.length; k++) {
          if (tail[k] === '-b' || tail[k] === '-B') { k++; continue }
          if (tail[k].startsWith('-')) continue
          add(absolute(tail[k], at, home))
          break
        }
      } else if (GIT_WRITES.has(sub) || (sub === 'stash' && rest[0] === 'pop')) add(at)
      continue
    }
    const plain = args.filter((a) => !a.startsWith('-'))
    if (cmd === 'patch') add(cwd)
    else if (cmd === 'rm' || cmd === 'tee') plain.forEach(fileAt)
    else if ((cmd === 'cp' || cmd === 'mv') && plain.length >= 2) fileAt(plain[plain.length - 1])
    else if (cmd === 'sed' && args.some((a) => a === '-i' || a.startsWith('-i'))) plain.slice(1).forEach(fileAt)
  }
  return [...dirs]
}
