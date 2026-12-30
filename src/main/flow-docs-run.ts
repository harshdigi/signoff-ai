// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'fs'
import { basename, join } from '../shared/path'
import { flowDocsBusy, type FlowDocsRun, type FlowToWrite } from '../shared/flow-docs-run'
import { headlessArgs } from './headless'
import { parseRun, recordRun, replyJson } from './map-claude'
import { indexDocs, reposNear, verifyDocs } from './flows'
import type { Store } from './store'

// Writes flow docs in the background: no session, no terminal, nothing on the board but one choice in the window.
// - Claude only reads: Read, Glob and Grep, inside the open folder (--restricted refuses anything outside it). It
//   answers with the text, and the app writes the files. So it needs no command and no permission.
// - One doc at a time, one project at a time, to keep the computer and your plan's limits free for your own work.
// - The docs folder is made with its first doc: a run you stop before that leaves nothing behind.
export const DOCS_MODEL = 'sonnet'
export const FIND_TIMEOUT_MS = 5 * 60_000
export const WRITE_TIMEOUT_MS = 10 * 60_000
export const DOC_BUDGET_USD = 3 // a run that goes past it is stopped by Claude Code and reported as not written
const MAX_FLOWS = 12

export type DocsRunner = (args: string[], o: { cwd: string; timeoutMs: number; signal: AbortSignal }) => Promise<{ code: number; out: string }>
type Deps = {
  db: Store
  run: DocsRunner
  houseStyle: () => string                              // resources/flow-docs-guide.md
  commitOf: (repo: string) => Promise<string | null>    // null: a repo with no commit yet
  firstDocWritten: (folder: string, target: string) => void
  changed: (r: FlowDocsRun | null) => void
}

const slugOf = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
const docOf = (target: string, slug: string): string => join(target, slug, 'CLAUDE.md')

export function findFlowsPrompt(repos: string[], documented: string[]): string {
  return [
    'List the main business flows of the code in this folder, for someone about to document them. Only read; change nothing.',
    `Repos here: ${repos.map((r) => basename(r)).join(', ')}.`,
    `Look at routes, services, jobs, models and pages. At most ${MAX_FLOWS} flows, the most important first. Group small ones.`,
    ...(documented.length ? [`Already documented, leave out: ${documented.join(', ')}.`] : []),
    'Answer with only this, between the tags: <map>{"flows":[{"name":"Refunds","covers":"one plain line on what it covers"}]}</map>'
  ].join('\n')
}

export function writeFlowPrompt(flow: FlowToWrite, others: FlowToWrite[], repos: string[], houseStyle: string): string {
  return [
    `Write the flow doc for "${flow.name}": ${flow.covers}`,
    'You can only read this folder. Do not try to write files: answer with the doc itself, as Markdown, between <doc> and </doc>. The app saves it.',
    repos.length > 1 ? `Several repos here (${repos.map((r) => basename(r)).join(', ')}): start each anchor with its repo folder.` : 'Anchors are relative to the repo root.',
    `Other flows have their own docs; link to them instead of repeating them: ${others.map((o) => `${o.name} (../${o.slug}/CLAUDE.md)`).join(', ') || 'none'}.`,
    '', 'HOUSE STYLE', houseStyle
  ].join('\n')
}

export function readFlows(value: unknown, documented: string[]): FlowToWrite[] {
  const listed = (value as { flows?: unknown })?.flows
  if (!Array.isArray(listed)) throw new Error('Claude returned no list of flows')
  const flows: FlowToWrite[] = []
  for (const f of listed as { name?: unknown; covers?: unknown }[]) {
    if (typeof f?.name !== 'string' || typeof f.covers !== 'string') continue
    const slug = slugOf(f.name)
    if (slug && !documented.includes(slug) && !flows.some((x) => x.slug === slug)) flows.push({ slug, name: f.name.trim(), covers: f.covers.trim() })
  }
  return flows.slice(0, MAX_FLOWS)
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export class FlowDocsWriter {
  private run: FlowDocsRun | null = null
  private abort: AbortController | null = null
  constructor(private deps: Deps) {}

  current(): FlowDocsRun | null { return this.run }

  // Finds the flows, then waits for your choice (write). Throws at once when it cannot start; the promise is the run.
  find(folder: string, target: string): Promise<void> {
    if (flowDocsBusy(this.run)) throw new Error(`Flow docs are already being written for ${basename(this.run!.folder)}.`)
    const repos = reposNear(target)
    if (!repos.length) throw new Error('There is no git project in this folder to write docs for.')
    const abort = this.begin({ folder, target, phase: 'finding', flows: [], chosen: [], written: [], notWritten: [], brokenLinks: 0, problem: null })
    return this.findFlows(target, repos, abort)
  }

  private async findFlows(target: string, repos: string[], abort: AbortController): Promise<void> {
    const documented = indexDocs(target).docs.filter((d) => d.endsWith('/CLAUDE.md')).map((d) => d.slice(0, -'/CLAUDE.md'.length))
    try {
      const flows = readFlows(replyJson(await this.ask(findFlowsPrompt(repos, documented), FIND_TIMEOUT_MS, abort)), documented)
      if (abort.signal.aborted) return
      if (!flows.length) return this.show({ phase: 'failed', problem: documented.length ? 'Claude found no flow that is not documented yet.' : 'Claude found no flows to document here.' })
      this.show({ phase: 'choose', flows })
    } catch (e) {
      if (!abort.signal.aborted) this.show({ phase: 'failed', problem: errorText(e) })
    }
  }

  write(slugs: string[]): Promise<void> {
    const r = this.run
    const abort = this.abort
    if (r?.phase !== 'choose' || !abort) throw new Error('There are no flows to choose from now.')
    const chosen = r.flows.filter((f) => slugs.includes(f.slug))
    if (!chosen.length) throw new Error('Choose at least one flow.')
    this.show({ phase: 'writing', chosen })
    return this.writeDocs(r, chosen, abort)
  }

  private async writeDocs(r: FlowDocsRun, chosen: FlowToWrite[], abort: AbortController): Promise<void> {
    const repos = reposNear(r.target)
    const style = this.deps.houseStyle()
    for (const flow of chosen) {
      try {
        const reply = await this.ask(writeFlowPrompt(flow, chosen.filter((o) => o !== flow), repos, style), WRITE_TIMEOUT_MS, abort)
        if (abort.signal.aborted) return
        const doc = /<doc>([\s\S]*)<\/doc>/.exec(reply)?.[1].trim()
        if (!doc) throw new Error('Claude did not answer with a doc')
        await this.save(r, flow, doc, repos)
        this.show({ written: [...this.run!.written, flow.slug] })
      } catch (e) {
        if (abort.signal.aborted) return
        this.show({ notWritten: [...this.run!.notWritten, { name: flow.name, why: errorText(e) }] })
      }
    }
    const { written, notWritten } = this.run!
    if (!written.length) return this.show({ phase: 'failed', problem: notWritten[0].why })
    const mine = new Set(written.map((slug) => `${slug}/CLAUDE.md`))
    this.show({ phase: 'done', brokenLinks: verifyDocs(r.target).broken.filter((b) => mine.has(b.doc)).length })
  }

  // Ends the running Claude too. Docs already written stay.
  stop(): void {
    if (!flowDocsBusy(this.run)) return
    this.abort?.abort()
    this.show({ phase: 'stopped' })
  }

  dismiss(): void {
    if (flowDocsBusy(this.run)) return
    this.run = null
    this.deps.changed(null)
  }

  private begin(r: FlowDocsRun): AbortController {
    this.abort = new AbortController()
    this.run = r
    this.deps.changed(r)
    return this.abort
  }

  private show(patch: Partial<FlowDocsRun>): void {
    this.run = { ...this.run!, ...patch }
    this.deps.changed(this.run)
  }

  private async ask(prompt: string, timeoutMs: number, abort: AbortController): Promise<string> {
    const { folder } = this.run!
    const args = [...headlessArgs(prompt, { model: DOCS_MODEL, output: 'json', maxBudgetUsd: DOC_BUDGET_USD }), '--restricted', '--strict-mcp-config', '--tools', 'Read,Glob,Grep']
    const r = await this.deps.run(args, { cwd: folder, timeoutMs, signal: abort.signal })
    if (abort.signal.aborted) return ''
    if (/unknown option.*--restricted/.test(r.out)) throw new Error('Your Claude Code is too old for this. Update it with: claude update')
    if (r.code !== 0) throw new Error(`Claude stopped: ${r.out.slice(0, 200)}`)
    const { reply, usage } = parseRun(r.out)
    recordRun(this.deps.db, `docs:${folder}`, 'flow-docs', usage, true)
    return reply
  }

  // A doc that is there already is never written over.
  private async save(r: FlowDocsRun, flow: FlowToWrite, doc: string, repos: string[]): Promise<void> {
    mkdirSync(join(r.target, flow.slug), { recursive: true })
    writeFileSync(docOf(r.target, flow.slug), doc + '\n', { flag: 'wx' })
    const index = join(r.target, 'CLAUDE.md')
    if (!existsSync(index)) writeFileSync(index, '# Flow docs\n\nHow this project works, one doc per flow. Every claim cites a file and line.\n\n')
    appendFileSync(index, `- [${flow.name}](${flow.slug}/CLAUDE.md): ${flow.covers}\n`)
    const meta = join(r.target, 'docs-meta.json')
    if (!existsSync(meta)) {
      const commits = await Promise.all(repos.map(async (repo) => [basename(repo), { commit: await this.deps.commitOf(repo) }] as const))
      writeFileSync(meta, JSON.stringify({ verified_at: new Date().toISOString().slice(0, 10), repos: Object.fromEntries(commits) }, null, 2) + '\n')
    }
    if (!this.run!.written.length) this.deps.firstDocWritten(r.folder, r.target)
  }
}
