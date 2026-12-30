// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { isAbsolute, join, realpathSync, sep } from '../shared/path'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { GATE_COMMANDS_MAX, kindOfCommand, kindOfName, namesOf, whyAlwaysPasses, type GateKind } from '../shared/gate-setup'
import { NEAR } from '../shared/project-map'
import { detectTasks, type Task } from './tasks'

// A repo's own checks, found without a model (SIGNOFF-62): what signoff gate suggest prints, and what a session
// reads before it proposes the gate (shared/gate-setup.ts).
// - Reads files only. Nothing is run, and nothing is written.
// - Every candidate says where the repo names it (path:line). A command no file names is never made up.
// - First the scripts and targets the Run panel already detects (tasks.ts), then bin/ scripts, the lint tools of
//   the Gemfile and pyproject.toml, then the run lines of the CI files.
export type GateCandidate = { label: string; command: string; source: string; kind: GateKind }

const read = (p: string): string | null => (existsSync(p) && statSync(p).isFile() ? readFileSync(p, 'utf8') : null)
const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// The first line that matches, counted from 1; null: none.
const lineOf = (text: string | null, re: RegExp, from = 1): number | null => {
  const at = (text ?? '').split('\n').findIndex((l, i) => i >= from - 1 && re.test(l))
  return text !== null && at >= 0 ? at + 1 : null
}
const at = (file: string, line: number | null): string | null => (line === null ? null : `${file}:${line}`)

// Where the repo names a task the Run panel detected (tasks.ts gives the command, not the line).
type Placed = { label: string; kind: GateKind; source: string | null }
function placeOf(root: string, t: Task): Placed | null {
  const file = (name: string): string | null => read(join(root, name))
  if (t.source === 'npm') {
    const pkg = file('package.json')
    const kind = kindOfName(t.label)
    return kind && { label: t.label, kind, source: at('package.json', lineOf(pkg, new RegExp(`^\\s*"${escaped(t.label)}"\\s*:`), lineOf(pkg, /"scripts"\s*:/) ?? 1)) }
  }
  if (t.source === 'make') {
    const target = t.label.replace(/^make /, '')
    const kind = kindOfName(target)
    return kind && { label: target, kind, source: at('Makefile', lineOf(file('Makefile'), new RegExp(`^${escaped(target)}:(?!=)`))) }
  }
  if (t.source === 'vscode') {
    const kind = t.group === 'test' ? 'test' : kindOfName(t.label.toLowerCase().replace(/\s+/g, '-'))
    return kind && { label: t.label, kind, source: at('.vscode/tasks.json', lineOf(file('.vscode/tasks.json'), new RegExp(`"label"\\s*:\\s*"${escaped(t.label)}"`))) }
  }
  if (t.group !== 'test') return null
  // The test command of a framework: the file that makes it this repo's.
  if (t.command === 'bundle exec rspec') return { label: 'rspec', kind: 'test', source: at('Gemfile', lineOf(file('Gemfile'), /rspec/)) }
  if (t.command === 'bin/rails test') return { label: 'test', kind: 'test', source: 'bin/rails:1' }
  if (t.command === 'python manage.py test') return { label: 'test', kind: 'test', source: 'manage.py:1' }
  if (t.command === 'pytest') return { label: 'pytest', kind: 'test', source: file('pytest.ini') !== null ? 'pytest.ini:1' : at('pyproject.toml', lineOf(file('pyproject.toml'), /\[tool\.pytest/)) }
  if (t.command === 'go test ./...') return { label: 'go test', kind: 'test', source: 'go.mod:1' }
  return null
}

// ---- CI files ----------------------------------------------------------------------------------------------------
// A CI line that is shell plumbing, not a command the gate can run by itself: it starts with a control word or an
// assignment, or it needs a value only the CI sets ($VAR, $(...), ${{ ... }}).
export const NOT_A_PLAIN_COMMAND = /^(?:(?:if|then|else|elif|fi|for|while|until|do|done|case|esac)(?:\s|$)|[{}]|[A-Za-z_][A-Za-z0-9_]*=)|\$/
type Step = { command: string; line: number }
const BLOCK = /^[|>][+-]?\d*$/ // a YAML block: the lines under it are the commands
const unquoted = (s: string): string => s.trim().replace(/^(['"])(.*)\1$/, '$2').trim()
const indent = (l: string): number => l.length - l.trimStart().length
// The shell lines of a CI file: what follows a key (run, command, script), on its line or in the block under it.
// Read line by line, with no YAML parser: a line number is wanted, and a file this cannot read gives no candidate.
export function ciSteps(text: string, keys: string[]): Step[] {
  const lines = text.split('\n')
  const key = new RegExp(`^(\\s*(?:-\\s+)?)(?:${keys.join('|')}):\\s*(.*)$`)
  const steps: Step[] = []
  lines.forEach((l, i) => {
    const m = key.exec(l)
    if (!m) return
    const rest = m[2].replace(/\s+#.*$/, '').trim()
    const add = (command: string, line: number): void => {
      // A line that goes on (\) is not a whole command: left out.
      if (command && !command.startsWith('#') && !command.endsWith('\\') && !/^[A-Za-z_-]+:(\s|$)/.test(command)) steps.push({ command, line })
    }
    if (rest && !BLOCK.test(rest)) return add(unquoted(rest), i + 1)
    // The block: lines further in than the key, or a list at the key's own depth ("script:" then "- cmd").
    const col = indent(l)
    const inBlock = (x: string): boolean => !x.trim() || indent(x) > col || (indent(x) === col && !m[1].includes('-') && /^\s*-\s/.test(x))
    for (let j = i + 1; j < lines.length && inBlock(lines[j]); j++) add(unquoted(lines[j].trim().replace(/^-\s+/, '')), j + 1)
  })
  return steps
}
function ciFiles(root: string): { file: string; keys: string[] }[] {
  const flows = join(root, '.github/workflows')
  const github = existsSync(flows) && statSync(flows).isDirectory() ? readdirSync(flows).filter((f) => /\.ya?ml$/.test(f)).sort().map((f) => ({ file: `.github/workflows/${f}`, keys: ['run'] })) : []
  return [...github, { file: '.gitlab-ci.yml', keys: ['script'] }, { file: '.circleci/config.yml', keys: ['run', 'command'] }]
}

export function gateCandidates(root: string): GateCandidate[] {
  const found: GateCandidate[] = []
  const add = (label: string, command: string, kind: GateKind, source: string | null): void => {
    if (!source || whyAlwaysPasses(command) || found.some((c) => c.command === command)) return
    let name = label
    for (let n = 2; found.some((c) => c.label === name); n++) name = `${label} ${n}`
    found.push({ label: name, command, kind, source })
  }
  // A package script that is a variant of another one listed (build:win beside build): left out, the base is enough to
  // choose from. A session can still propose a variant: a proposal is checked against the file, not this list.
  const tasks = detectTasks(root).tasks
  const scripts = new Set(tasks.filter((t) => t.source === 'npm').map((t) => t.label))
  const variant = (t: Task): boolean => t.source === 'npm' && t.label.includes(':') && scripts.has(t.label.split(':')[0])
  for (const t of tasks.filter((x) => !variant(x))) {
    const p = placeOf(root, t)
    if (p) add(p.label, t.command, p.kind, p.source)
  }
  const bin = join(root, 'bin')
  if (existsSync(bin) && statSync(bin).isDirectory()) {
    for (const f of readdirSync(bin).sort()) {
      const kind = kindOfName(f)
      if (kind && statSync(join(bin, f)).isFile()) add(f, `bin/${f}`, kind, `bin/${f}:1`)
    }
  }
  add('rubocop', 'bundle exec rubocop', 'lint', at('Gemfile', lineOf(read(join(root, 'Gemfile')), /^\s*gem\s+['"]rubocop/)))
  add('ruff', 'ruff check .', 'lint', at('pyproject.toml', lineOf(read(join(root, 'pyproject.toml')), /\[tool\.ruff/)))
  for (const ci of ciFiles(root)) {
    for (const s of ciSteps(read(join(root, ci.file)) ?? '', ci.keys)) {
      const kind = NOT_A_PLAIN_COMMAND.test(s.command) ? null : kindOfCommand(s.command)
      if (kind) add(kind, s.command, kind, `${ci.file}:${s.line}`)
    }
  }
  return found.slice(0, GATE_COMMANDS_MAX)
}

// ---- checking a place --------------------------------------------------------------------------------------------
const MAX_BYTES = 2 * 1024 * 1024
const word = (name: string): RegExp => new RegExp(`(^|[^A-Za-z0-9_])${escaped(name)}($|[^A-Za-z0-9_])`)
// Why `source` (path:line, from the repo's top) does not name `command`; null: it does.
// - The file is inside the repo, the line is in it, and the command or its name stands within NEAR lines of it
//   (the project map's distance, shared/project-map.ts). The command as written counts anywhere on a line; its
//   name (shared/gate-setup.ts namesOf) only as a whole word.
export function sourceProblem(repo: string, command: string, source: string): string | null {
  const m = /^(.+):(\d+)$/.exec(source.trim())
  if (!m) return `"${source}" is not a place: write path:line, the path from the repo's top`
  const [, path, n] = m
  const line = Number(n)
  if (isAbsolute(path)) return `${path} is not a path from the repo's top`
  if (!existsSync(repo)) return `the repo ${repo} is not there`
  const top = realpathSync(repo)
  const file = join(top, path)
  if (!existsSync(file) || !statSync(file).isFile()) return `${path} is not a file in this repo`
  const real = realpathSync(file)
  if (!real.startsWith(top + sep)) return `${path} is outside the repo`
  if (statSync(real).size > MAX_BYTES) return `${path} is too large to check`
  const lines = readFileSync(real, 'utf8').split('\n')
  if (line < 1 || line > lines.length) return `${path} has ${lines.length} lines, so line ${line} is not in it`
  const near = lines.slice(Math.max(0, line - 1 - NEAR), line + NEAR)
  const { whole, name } = namesOf(command)
  if (near.some((l) => l.includes(whole) || (name !== null && word(name).test(l)))) return null
  return `${path}:${line} does not name it: neither "${whole}"${name ? ` nor "${name}"` : ''} is within ${NEAR} lines of that line`
}
