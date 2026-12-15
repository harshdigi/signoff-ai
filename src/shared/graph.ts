// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFile, execFileSync } from 'child_process'
import { appendFileSync, existsSync, readFileSync } from 'fs'
import { homedir } from 'os'
import { delimiter, join, relative } from 'path'
import { cp } from 'fs/promises'

// Code graph (SIGNOFF-46-GRAPH): Graphify parses a repo into a local graph (tree-sitter, no model).
// - Always code-only and local: never a --backend, never Graphify Cloud, never `graphify install` or its git hooks (D3).
// - graphify-out/ stays out of git through .git/info/exclude, which is local and never committed (D3).
// - A graph is updated right before it is used; nothing runs in the background (D4).
// - It sees static references only: Rails callbacks, concerns and dynamic dispatch are invisible to it.

export const OUT = 'graphify-out'
export const GRAPH_FILE = join(OUT, 'graph.json')
const TIMEOUT_MS = 120_000
export const MAX_FILES = 20

export type Dependent = { file: string; via: string[] } // a file outside the diff, and what in the diff it uses
// related: files outside the diff that call what the diff calls (SIGNOFF-51); absent on reviews made before it.
export type Impact = { files: Dependent[]; more: number; note: string; related?: { files: Dependent[]; more: number } }

// The graphify binary: on PATH, or in ~/.local/bin where `uv tool install` puts it. null when not installed.
export function graphifyBin(env: NodeJS.ProcessEnv = process.env): string | null {
  const dirs = [...(env.PATH ?? '').split(delimiter), join(homedir(), '.local', 'bin')]
  for (const d of dirs) {
    const p = join(d, 'graphify')
    if (d && existsSync(p)) return p
  }
  return null
}

export const hasGraph = (repo: string): boolean => existsSync(join(repo, GRAPH_FILE))

// graphify-out/ in the repo's local exclude file, once.
export function excludeOut(repo: string): void {
  const f = join(repo, '.git', 'info', 'exclude')
  if (!existsSync(join(repo, '.git', 'info'))) return // not a plain git checkout (a worktree's .git is a file): left alone
  const now = existsSync(f) ? readFileSync(f, 'utf8') : ''
  if (now.split('\n').some((l) => l.trim() === `${OUT}/` || l.trim() === OUT)) return
  appendFileSync(f, `${now && !now.endsWith('\n') ? '\n' : ''}# Signoff AI code graph (local only)\n${OUT}/\n`)
}

// Build (first time) or update (only changed files) the repo's graph. Throws with graphify's message on failure.
// --no-cluster: clustering can name communities with an LLM it finds by itself, and nothing here needs clusters.
export const buildArgs = (repo: string, mode: 'build' | 'update'): string[] =>
  mode === 'build' ? ['extract', repo, '--code-only', '--no-cluster'] : ['update', repo, '--no-cluster']

// The environment graphify runs in: no model API keys (a second guard behind --code-only), no query log.
const MODEL_KEYS = /^(ANTHROPIC|OPENAI|GEMINI|GOOGLE|DEEPSEEK|MOONSHOT|KIMI|AZURE_OPENAI|AWS|OLLAMA)_|^GRAPHIFY_BACKEND$/
// For a terminal, which can only add variables: `env -u KEY ...` in front of graphify instead.
export const unsetModelKeys = (env: NodeJS.ProcessEnv): string[] => Object.keys(env).filter((k) => MODEL_KEYS.test(k)).flatMap((k) => ['-u', k])
export const safeEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.entries(env).filter(([k]) => !MODEL_KEYS.test(k))), GRAPHIFY_QUERY_LOG_DISABLE: '1'
})

export function refresh(repo: string, bin: string, mode: 'build' | 'update'): void {
  excludeOut(repo)
  execFileSync(bin, buildArgs(repo, mode), { cwd: repo, env: safeEnv(process.env), timeout: TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
}

// The same update without blocking, for the app's main process (the Map tab, SIGNOFF-51).
export function refreshAsync(repo: string, bin: string): Promise<void> {
  excludeOut(repo)
  return new Promise((done, fail) => {
    execFile(bin, buildArgs(repo, 'update'), { cwd: repo, env: safeEnv(process.env), timeout: TIMEOUT_MS, encoding: 'utf8' }, (e, _out, err) => (e ? fail(new Error(err.trim() || e.message)) : done()))
  })
}

type Node = { id: string | number; source_file?: string; label?: string }
type Edge = { source: string | number; target: string | number; relation?: string }
export type Graph = { nodes: Node[]; edges: Edge[] }

// graph.json is NetworkX node-link data; newer NetworkX writes "edges", older "links".
export function readGraph(text: string): Graph {
  const g = JSON.parse(text) as { nodes?: Node[]; edges?: Edge[]; links?: Edge[] }
  if (!Array.isArray(g.nodes)) throw new Error('graph.json has no nodes list')
  return { nodes: g.nodes, edges: g.edges ?? g.links ?? [] }
}

// Each node's repo-relative file (null when it has none) and label, and a path made repo-relative the same way.
function filesOf(graph: Graph, repo: string): { rel: (f: string) => string; fileOf: Map<string, string | null>; labelOf: Map<string, string> } {
  const rel = (f: string): string => (f.startsWith('/') ? relative(repo, f) : f).replace(/^\.\//, '')
  return {
    rel,
    fileOf: new Map(graph.nodes.map((n) => [String(n.id), n.source_file ? rel(n.source_file) : null])),
    labelOf: new Map(graph.nodes.map((n) => [String(n.id), n.label ?? String(n.id)]))
  }
}
const byMostVia = (by: Map<string, Set<string>>): Dependent[] =>
  [...by].map(([file, via]) => ({ file, via: [...via].slice(0, 5) })).sort((a, b) => b.via.length - a.via.length || a.file.localeCompare(b.file))

// Files outside the diff that reference what changed: edges whose target is in a changed file and whose source is
// not (direct references, one step). Grouped by file, most references first, at most MAX_FILES. Paths repo-relative.
export function dependents(graph: Graph, repo: string, changed: string[]): Impact {
  const { rel, fileOf, labelOf } = filesOf(graph, repo)
  const inDiff = new Set(changed.map(rel))
  const by = new Map<string, Set<string>>()
  for (const e of graph.edges) {
    const to = fileOf.get(String(e.target))
    const from = fileOf.get(String(e.source))
    if (e.relation === 'contains' || !to || !from || !inDiff.has(to) || inDiff.has(from)) continue // contains: a file's own symbols
    const via = by.get(from) ?? new Set<string>()
    via.add(`${labelOf.get(String(e.target))}${e.relation ? ` (${e.relation})` : ''}`)
    by.set(from, via)
  }
  const all = byMostVia(by)
  return { files: all.slice(0, MAX_FILES), more: Math.max(0, all.length - MAX_FILES), note: 'Static references only: callbacks, concerns and dynamic dispatch are not seen.' }
}

// Related paths not changed (SIGNOFF-51): sibling callers. For each file in the diff, what it calls outside the diff;
// then other files that call the same things, outside the diff and not in skip (files already listed as affected).
// - Only "calls" edges: imports would make every user of a shared module a sibling.
// - Most shared callees first, at most MAX_RELATED. Meant as "you changed one caller; did you mean to leave these?"
export const MAX_RELATED = 10
export function related(graph: Graph, repo: string, changed: string[], skip: string[]): { files: Dependent[]; more: number } {
  const { rel, fileOf, labelOf } = filesOf(graph, repo)
  const inDiff = new Set(changed.map(rel))
  const calls = graph.edges.filter((e) => e.relation === 'calls')
  const callees = new Set(calls.filter((e) => inDiff.has(fileOf.get(String(e.source)) ?? '') && !inDiff.has(fileOf.get(String(e.target)) ?? '')).map((e) => String(e.target)))
  const out = new Set(skip.map(rel))
  const by = new Map<string, Set<string>>()
  for (const e of calls) {
    const from = fileOf.get(String(e.source))
    if (!callees.has(String(e.target)) || !from || inDiff.has(from) || out.has(from) || from === fileOf.get(String(e.target))) continue
    const via = by.get(from) ?? new Set<string>()
    via.add(labelOf.get(String(e.target))!)
    by.set(from, via)
  }
  const all = byMostVia(by)
  return { files: all.slice(0, MAX_RELATED), more: Math.max(0, all.length - MAX_RELATED) }
}

// The project map's start (SIGNOFF-51): the changed files the graph knows, plus files one reference away (callers and
// callees), and the references between them, one link per pair of files.
// - Neighbours with the most references first, at most MAX_NEIGHBOURS; the rest are counted in more.
// - Link label: up to three "relation symbol" pairs, e.g. "calls verify(), imports_from otp.ts".
export const MAX_NEIGHBOURS = 30
export type FileLink = { from: string; to: string; label: string }
export type Neighbourhood = { changed: string[]; neighbours: string[]; links: FileLink[]; more: number }
export function neighbourhood(graph: Graph, repo: string, changedFiles: string[]): Neighbourhood {
  const { rel, fileOf, labelOf } = filesOf(graph, repo)
  const known = new Set([...fileOf.values()].filter((f): f is string => !!f))
  const changed = [...new Set(changedFiles.map(rel))].filter((f) => known.has(f)).sort()
  const inDiff = new Set(changed)
  const pairs = new Map<string, Set<string>>()
  const score = new Map<string, number>()
  for (const e of graph.edges) {
    const from = fileOf.get(String(e.source))
    const to = fileOf.get(String(e.target))
    if (e.relation === 'contains' || !from || !to || from === to || (!inDiff.has(from) && !inDiff.has(to))) continue
    const key = `${from}\n${to}`
    pairs.set(key, (pairs.get(key) ?? new Set()).add(`${e.relation ?? 'uses'} ${labelOf.get(String(e.target))}`))
    for (const f of [from, to]) if (!inDiff.has(f)) score.set(f, (score.get(f) ?? 0) + 1)
  }
  const ranked = [...score].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([f]) => f)
  const neighbours = ranked.slice(0, MAX_NEIGHBOURS)
  const shown = new Set([...changed, ...neighbours])
  const links = [...pairs].map(([key, uses]) => {
    const [from, to] = key.split('\n')
    const list = [...uses]
    return { from, to, label: list.slice(0, 3).join(', ') + (list.length > 3 ? ` +${list.length - 3}` : '') }
  }).filter((l) => shown.has(l.from) && shown.has(l.to))
  return { changed, neighbours, links, more: Math.max(0, ranked.length - MAX_NEIGHBOURS) }
}

// Every reference between two files, counted (SIGNOFF-51 zoom levels): one entry per ordered file pair.
// - weight: how many graph edges go from one file to the other, any relation but contains (a file's own symbols).
export type WeightedLink = { from: string; to: string; weight: number }
export function fileLinks(graph: Graph, repo: string): WeightedLink[] {
  const { fileOf } = filesOf(graph, repo)
  const by = new Map<string, number>()
  for (const e of graph.edges) {
    const from = fileOf.get(String(e.source))
    const to = fileOf.get(String(e.target))
    if (e.relation === 'contains' || !from || !to || from === to) continue
    const key = `${from}\n${to}`
    by.set(key, (by.get(key) ?? 0) + 1)
  }
  return [...by].map(([key, weight]) => {
    const [from, to] = key.split('\n')
    return { from, to, weight }
  })
}

// For signoff propose: update the repo's graph, then what depends on the changed files.
// - skipped: no graphify, or no graph built for this repo yet (the usual case, said nowhere);
// - failed: a graph exists but updating or reading it failed (said, so a broken graph is noticed).
// Either way the proposal goes ahead without it.
export function impactOf(repo: string, changed: string[]): { impact: Impact } | { skipped: string } | { failed: string } {
  const bin = graphifyBin()
  if (!bin) return { skipped: 'graphify is not installed' }
  if (!hasGraph(repo)) return { skipped: 'no code graph for this repo' }
  try {
    refresh(repo, bin, 'update')
    const graph = readGraph(readFileSync(join(repo, GRAPH_FILE), 'utf8'))
    const impact = dependents(graph, repo, changed)
    return { impact: { ...impact, related: related(graph, repo, changed, impact.files.map((f) => f.file)) } }
  } catch (e) {
    return { failed: `code graph not used: ${(e as Error).message.split('\n')[0].slice(0, 160)}` }
  }
}

// One line for the session-start brief, only when this repo has a graph and graphify is installed.
export function graphBrief(top: string): string[] {
  if (!top || !graphifyBin() || !hasGraph(top)) return []
  return ['## Code graph', `This repo (${top}) has a code graph. To find callers, paths or what a change affects, prefer`,
    '  signoff graph query "<words>" | explain "<name>" | path "<A>" "<B>" | affected "<name>"',
    'over grepping many files. It sees static references only (not callbacks, concerns or dynamic dispatch).']
}

// The graph for the checkout the map shows. A worktree's branch work exists only in its own files, so a graph of the main
// checkout cannot show it. A checkout without its own graph starts from a copy of the main checkout's (seeded); the
// update that follows re-reads only the files that differ. null: neither has a graph yet.
export async function graphFor(repo: string, top: string): Promise<{ at: string; seeded: boolean } | null> {
  if (hasGraph(top)) return { at: top, seeded: false }
  if (top === repo || !hasGraph(repo)) return null
  await cp(join(repo, OUT), join(top, OUT), { recursive: true })
  return { at: top, seeded: true }
}
