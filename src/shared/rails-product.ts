// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// The Rails product reader (SIGNOFF-51, Map β): business flows read from a Rails app's code.
// - State machines: AASM blocks in models and concerns (states, events, transitions, guards, side effects).
// - Triggers: where each event is fired (`.pay!`, `aasm.fire!(:pay)`, `may_pay?`), by whom (controller with its
//   route, webhook, job, service, rake), under which conditions (the if / unless / case lines around it, verbatim).
// - Direct writes: status changes that skip AASM (update!(status: …), update_column(:status, …), status = …).
// - Features: one per state machine, one per controller (its routes → action → services → events it fires).
// - A line scanner, not a Ruby parser: it expects rubocop-formatted code (blocks closed at their own indent).
import type { At, Basis, ProductFlow, ProductModel, ProductNode, ProductReader, FlowStep } from './product-map'

export type EffectKind = 'webhook' | 'job' | 'notify' | 'call'
export type MachineEffect = { when: string; kind: EffectKind; text: string; at: At }
// from: [] means from any state. guard: the guard / if / unless options as written.
export type MachineTransition = { from: string[]; to: string; guard: string | null; at: At }
export type MachineEvent = { name: string; at: At; transitions: MachineTransition[]; effects: MachineEffect[] }
export type MachineState = { name: string; initial: boolean; at: At }
export type CallerKind = 'controller' | 'webhook' | 'job' | 'service' | 'model' | 'rake' | 'other'
// check: a may_<event>? test, not a fire. conditions: the lines around the call that decide whether it runs.
export type MachineTrigger = {
  event: string; call: string; at: At; check: boolean; basis: Basis
  caller: { kind: CallerKind; name: string; route: string | null }
  conditions: { text: string; at: At }[]
}
export type DirectWrite = { text: string; at: At; caller: string }
// id: Model, or Model:name for a named machine. column: the status column it drives.
export type StateMachine = {
  id: string; model: string; name: string | null; column: string; file: string; line: number
  states: MachineState[]; events: MachineEvent[]; triggers: MachineTrigger[]; writes: DirectWrite[]
}

// ---- helpers ------------------------------------------------------------------------------------------------------
const indentOf = (l: string): number => /^\s*/.exec(l)![0].length
const blank = (l: string): boolean => !l.trim() || /^\s*#/.test(l)
// The line after a block opened on line i ends: the first non-blank line at or left of its indent (its `end`).
export function blockEnd(lines: string[], i: number): number {
  const k = indentOf(lines[i])
  let j = i + 1
  while (j < lines.length && (blank(lines[j]) || indentOf(lines[j]) > k)) j++
  return j
}
export const snake = (name: string): string => name.split('::').pop()!.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase()
const symbolsIn = (text: string): string[] => {
  const arr = /%[iw]\[([^\]]*)\]/.exec(text)
  if (arr) return arr[1].split(/\s+/).filter(Boolean)
  const list = /^\s*\[([^\]]*)\]/.exec(text)
  if (list) return [...list[1].matchAll(/:(\w+)/g)].map((m) => m[1])
  const one = /^\s*:(\w+)/.exec(text)
  return one ? [one[1]] : []
}
export function effectKind(text: string): EffectKind {
  if (/webhook/i.test(text)) return 'webhook'
  if (/perform_(later|async|in|at)|\bJob\b|Job\.|Worker\./.test(text)) return 'job'
  if (/mail|email|notif|deliver/i.test(text)) return 'notify'
  return 'call'
}
const EFFECT_HOOKS = 'after_commit|after_all_commits|after|before|success|after_enter|before_enter|after_exit|error|ensure'

// ---- AASM ---------------------------------------------------------------------------------------------------------
export type ParsedMachine = { owner: string; name: string | null; namespace: string | null; column: string; file: string; line: number; states: MachineState[]; events: MachineEvent[] }
export function parseAasm(file: string, src: string): ParsedMachine[] {
  const lines = src.split('\n')
  const owner = ownerOf(src) ?? file
  const out: ParsedMachine[] = []
  for (let i = 0; i < lines.length; i++) {
    const head = /^\s*aasm\b(.*?)\s+do\s*(\|.*\|)?\s*$/.exec(lines[i])
    if (!head) continue
    const opts = head[1]
    const end = blockEnd(lines, i)
    const m: ParsedMachine = {
      owner, file, line: i + 1, states: [], events: [],
      name: /^\(\s*:(\w+)/.exec(opts)?.[1] ?? null,
      namespace: /namespace:\s*:(\w+)/.exec(opts)?.[1] ?? null,
      column: /column:\s*:?['"]?(\w+)/.exec(opts)?.[1] ?? 'aasm_state'
    }
    for (let j = i + 1; j < end; j++) {
      const l = lines[j]
      const st = /^\s*state\s+(.*)$/.exec(l)
      if (st) {
        const names = [...st[1].split(/\s\w+:/)[0].matchAll(/:(\w+)/g)].map((x) => x[1])
        const initial = /initial:\s*true/.test(st[1])
        names.forEach((name, k) => m.states.push({ name, initial: initial && k === 0, at: { file, line: j + 1 } }))
        continue
      }
      const ev = /^\s*event\s+:(\w+)(.*)$/.exec(l)
      if (!ev) continue
      const event: MachineEvent = { name: ev[1], at: { file, line: j + 1 }, transitions: [], effects: [] }
      const evGuard = optionText(ev[2], ['guard', 'if', 'unless'])
      for (const hook of EFFECT_HOOKS.split('|')) {
        const o = new RegExp(`\\b${hook}:\\s*(:\\w+|\\[[^\\]]*\\]|->\\s*\\{[^}]*\\})`).exec(ev[2])
        if (o) event.effects.push({ when: hook, kind: effectKind(o[1]), text: o[1], at: { file, line: j + 1 } })
      }
      const evEnd = /\bdo\s*(\|.*\|)?\s*$/.test(ev[2]) ? blockEnd(lines, j) : j + 1
      for (let k = j + 1; k < evEnd; k++) {
        const t = /^\s*transitions\b(.*)$/.exec(lines[k])
        if (t) {
          let text = t[1]
          let last = k
          while (/,\s*$/.test(lines[last]) && last + 1 < evEnd) text += ' ' + lines[++last].trim()
          const from = /from:\s*(%[iw]\[[^\]]*\]|\[[^\]]*\]|:\w+)/.exec(text)
          const to = /to:\s*:(\w+)/.exec(text)
          if (to) {
            const guard = [evGuard, optionText(text, ['guard', 'if', 'unless'])].filter(Boolean).join(' and ') || null
            event.transitions.push({ from: from ? symbolsIn(from[1]) : [], to: to[1], guard, at: { file, line: k + 1 } })
          }
          const after = /\bafter:\s*(:\w+|->\s*\{[^}]*\})/.exec(text)
          if (after) event.effects.push({ when: 'after', kind: effectKind(after[1]), text: after[1], at: { file, line: k + 1 } })
          k = last
          continue
        }
        const hook = new RegExp(`^\\s*(${EFFECT_HOOKS})\\b\\s*(.*)$`).exec(lines[k])
        if (!hook) continue
        const rest = hook[2]
        const inline = /^\{\s*(?:\|[^|]*\|)?\s*(.*?)\s*\}\s*$/.exec(rest)
        if (inline) { event.effects.push({ when: hook[1], kind: effectKind(inline[1]), text: inline[1], at: { file, line: k + 1 } }); continue }
        if (/^:\w+/.test(rest)) { event.effects.push({ when: hook[1], kind: effectKind(rest), text: rest.trim(), at: { file, line: k + 1 } }); continue }
        if (!/\bdo\b/.test(rest)) continue
        const hookEnd = blockEnd(lines, k)
        // one effect per statement: a continued line (open paren, trailing dot or comma) joins the one before
        for (let s = k + 1; s < hookEnd; s++) {
          if (blank(lines[s])) continue
          const prev = event.effects[event.effects.length - 1]
          const continued = /[,(.]\s*$/.test(lines[s - 1]) || /^\s*[.)]/.test(lines[s])
          if (prev && prev.at.line > k + 1 && continued && prev.when === hook[1]) { prev.text += ' ' + lines[s].trim(); prev.kind = effectKind(prev.text); continue }
          event.effects.push({ when: hook[1], kind: effectKind(lines[s]), text: lines[s].trim(), at: { file, line: s + 1 } })
        }
        k = hookEnd
      }
      m.events.push(event)
      j = evEnd - 1
    }
    // states declared in a loop (Payout.statuses.each_key …): named from the transitions, the initial from the
    // `if state == 'x'` branch that passes initial: true
    if (!m.states.length && m.events.length) {
      const block = lines.slice(i, end).join('\n')
      const initial = /state\s*==\s*['":](\w+)['"]?\s*\n\s*state\b[^\n]*initial:\s*true/.exec(block)?.[1] ?? null
      const names = [...new Set([...(initial ? [initial] : []), ...m.events.flatMap((e) => e.transitions.flatMap((t) => [...t.from, t.to]))])]
      m.states = names.map((name) => ({ name, initial: name === initial, at: { file, line: i + 1 } }))
    }
    out.push(m)
    i = end
  }
  return out
}
// The class or module a file defines, nested modules joined (Mandates::MandateStateMachine).
function ownerOf(src: string): string | null {
  const names: string[] = []
  let last = -1
  for (const m of src.matchAll(/^(\s*)(?:class|module)\s+([\w:]+)/gm)) {
    if (m[1].length <= last) break
    names.push(m[2])
    last = m[1].length
  }
  return names.length ? names.join('::') : null
}

// The text of the named options (guard: :x, if: -> { … }), joined with "and".
function optionText(text: string, names: string[]): string {
  const parts: string[] = []
  for (const n of names) {
    const m = new RegExp(`\\b${n}:\\s*(->\\s*(?:\\([^)]*\\)\\s*)?\\{[^}]*\\}|\\[[^\\]]*\\]|:[\\w?!]+|proc\\s*\\{[^}]*\\}|[\\w.?!]+)`).exec(text)
    if (m) parts.push(`${n}: ${m[1]}`)
  }
  return parts.join(' and ')
}

// ---- routes -------------------------------------------------------------------------------------------------------
// controller: its path under app/controllers without _controller ("api/admin/parcels").
export type RailsRoute = { verb: string; path: string; controller: string; action: string; line: number }
const DEFAULT_ACTIONS: Record<string, string[]> = {
  resources: ['index', 'show', 'new', 'create', 'edit', 'update', 'destroy'],
  resource: ['show', 'new', 'create', 'edit', 'update', 'destroy']
}
const ACTION_ROUTE: Record<string, [string, string]> = {
  index: ['GET', ''], create: ['POST', ''], new: ['GET', '/new'], show: ['GET', '/:id'], edit: ['GET', '/:id/edit'], update: ['PATCH', '/:id'], destroy: ['DELETE', '/:id']
}
type RouteFrame = { indent: number; path: string; module: string; resource: { controller: string; path: string; member: string } | null; on: 'member' | 'collection' | null }
const joinUrl = (...parts: string[]): string => '/' + parts.map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/')
const joinMod = (a: string, b: string): string => [a, b].filter(Boolean).join('/')
const optionOf = (text: string, name: string): string | null => new RegExp(`\\b${name}:\\s*['":]?([\\w/.:-]*)`).exec(text)?.[1] ?? null

export function parseRoutes(src: string): RailsRoute[] {
  const lines = src.split('\n')
  const out: RailsRoute[] = []
  const stack: RouteFrame[] = [{ indent: -1, path: '', module: '', resource: null, on: null }]
  const top = (): RouteFrame => stack[stack.length - 1]
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].replace(/\s+#.*$/, '')
    if (blank(l)) continue
    const k = indentOf(l)
    while (stack.length > 1 && /^\s*end\b/.test(l) && top().indent >= k) stack.pop()
    if (/^\s*end\b/.test(l)) continue
    while (stack.length > 1 && top().indent >= k) stack.pop()
    const t = top()
    const opens = /\bdo\s*(\|.*\|)?\s*$/.test(l)
    const push = (f: Partial<RouteFrame>): void => { if (opens) stack.push({ ...t, indent: k, ...f }) }
    let m: RegExpExecArray | null
    if ((m = /^\s*namespace\s+['":]?([\w-]+)['"]?(.*)$/.exec(l))) {
      push({ path: joinUrl(t.path, optionOf(m[2], 'path') ?? m[1]), module: joinMod(t.module, optionOf(m[2], 'module') ?? m[1]), resource: null })
    } else if ((m = /^\s*scope\b\s*\(?\s*(['":][\w/:-]*['"]?)?(.*)$/.exec(l))) {
      const seg = (m[1] ?? '').replace(/['":]/g, '') || optionOf(m[2], 'path') || ''
      const mod = optionOf(m[2], 'module')
      push({ path: joinUrl(t.path, seg), module: mod ? joinMod(t.module, mod) : t.module })
    } else if ((m = /^\s*(resources|resource)\s+:(\w+)(.*)$/.exec(l))) {
      const kind = m[1]
      const name = m[2]
      const opts = m[3]
      const segPath = optionOf(opts, 'path') ?? name
      const ctl = joinMod(optionOf(opts, 'module') ? joinMod(t.module, optionOf(opts, 'module')!) : t.module, optionOf(opts, 'controller') ?? (kind === 'resource' && !name.endsWith('s') ? `${name}s` : name))
      const base = t.resource ? joinUrl(t.path, t.resource.path, t.on === 'collection' ? '' : `:${singular(t.resource.path)}_id`, segPath) : joinUrl(t.path, segPath)
      const only = /only:\s*(%i\[[^\]]*\]|\[[^\]]*\]|:\w+)/.exec(opts)
      const except = /except:\s*(%i\[[^\]]*\]|\[[^\]]*\]|:\w+)/.exec(opts)
      let actions = DEFAULT_ACTIONS[kind]
      if (only) actions = symbolsIn(only[1]).filter((a) => ACTION_ROUTE[a])
      if (except) actions = actions.filter((a) => !symbolsIn(except[1]).includes(a))
      for (const a of actions) {
        const [verb, suffix] = ACTION_ROUTE[a]
        out.push({ verb, path: base + (kind === 'resource' ? suffix.replace('/:id', '') : suffix), controller: ctl, action: a, line: i + 1 })
      }
      push({ path: t.path, resource: { controller: ctl, path: t.resource ? base.slice(joinUrl(t.path).length) : segPath, member: kind === 'resource' ? '' : ':id' }, on: null })
      if (opens) top().path = t.resource ? base.slice(0, base.length - segPath.length).replace(/\/$/, '') : t.path
    } else if ((m = /^\s*(member|collection)\s+do\b/.exec(l))) {
      push({ on: m[1] as 'member' | 'collection' })
    } else if ((m = /^\s*(get|post|put|patch|delete|match)\s+(?:\(\s*)?['":]?([^'",\s)]*)['"]?(.*)$/.exec(l))) {
      const opts = m[3]
      const to = /(?:to:|=>)\s*['"]([\w/]+)#(\w+)['"]/.exec(opts)
      const raw = m[2]
      const on = (optionOf(opts, 'on') as 'member' | 'collection' | null) ?? t.on
      let controller: string
      let action: string
      if (to) {
        controller = to[1].startsWith('/') ? to[1].slice(1) : joinMod(t.module, to[1])
        action = to[2]
      } else if (t.resource) {
        controller = optionOf(opts, 'controller') ? joinMod(t.module, optionOf(opts, 'controller')!) : t.resource.controller
        action = optionOf(opts, 'action') ?? raw.replace(/^\//, '').replace(/[-/]/g, '_')
      } else continue
      const base = t.resource ? joinUrl(t.path, t.resource.path, on === 'member' && t.resource.member ? t.resource.member : '') : t.path
      out.push({ verb: m[1] === 'match' ? 'ANY' : m[1].toUpperCase(), path: joinUrl(base, raw), controller, action, line: i + 1 })
    } else push({})
  }
  return out
}
const singular = (p: string): string => p.split('/').pop()!.replace(/-/g, '_').replace(/ies$/, 'y').replace(/s$/, '')

// ---- triggers -----------------------------------------------------------------------------------------------------
type Scope = { cls: string; method: string | null; methodLine: number | null; conditions: { text: string; at: At }[] }
const CONDITION = /^\s*(if|unless|elsif|else|when|case|while|until)\b/
// What encloses line idx: its class (modules joined), method, and the condition lines around it (outermost first).
export function scopeAt(file: string, lines: string[], idx: number): Scope {
  let min = indentOf(lines[idx])
  const names: string[] = []
  let method: string | null = null
  let methodLine: number | null = null
  const conditions: { text: string; at: At }[] = []
  if (/\s(if|unless)\s/.test(lines[idx].replace(/#.*$/, '')) && !CONDITION.test(lines[idx])) conditions.push({ text: lines[idx].trim(), at: { file, line: idx + 1 } })
  let head: number | null = null // an else / elsif / when at this indent: its if / case is above at the same indent
  for (let j = idx - 1; j >= 0; j--) {
    const l = lines[j]
    if (blank(l)) continue
    const k = indentOf(l)
    if (head !== null && k === head && /^\s*(if|unless|case)\b/.test(l)) { conditions.unshift({ text: l.trim(), at: { file, line: j + 1 } }); head = null; continue }
    if (k >= min) continue
    min = k
    head = null
    const def = /^\s*def\s+(self\.)?([\w?!=]+)/.exec(l)
    const cls = /^\s*(?:class|module)\s+([\w:]+)/.exec(l)
    if (def && !method) { method = def[2]; methodLine = j + 1; continue }
    if (cls) { names.unshift(cls[1]); continue }
    if (!method && CONDITION.test(l)) {
      conditions.unshift({ text: l.trim(), at: { file, line: j + 1 } })
      if (/^\s*(else|elsif|when)\b/.test(l)) head = k
    }
  }
  return { cls: names.join('::') || file, method, methodLine, conditions }
}

const isController = (f: string): boolean => f.startsWith('app/controllers/')
// name: Class#method; a webhook when the file, class or method says webhook or callback.
export function callerKind(file: string, name: string, src: string): CallerKind {
  if (file.endsWith('.rake') || file.startsWith('lib/tasks/')) return 'rake'
  if (/webhook|callback/i.test(file) || /webhook|callback/i.test(name)) return 'webhook'
  if (isController(file)) return 'controller'
  if (file.startsWith('app/jobs/') || file.startsWith('app/workers/') || /include\s+Sidekiq::(Job|Worker)/.test(src)) return 'job'
  if (file.startsWith('app/models/')) return 'model'
  if (file.startsWith('app/') || file.startsWith('lib/')) return 'service'
  return 'other'
}
const controllerOf = (file: string): string | null => /^app\/controllers\/(.+)_controller\.rb$/.exec(file)?.[1] ?? null
export const routeText = (r: RailsRoute): string => `${r.verb} ${r.path}`

// The receiver's last word before .event!: "@payment.parcel&.complete!" → "parcel"; none: ""; a call's result
// ("Foo.new(x).reconcile!"): null, nothing to match it by.
const receiverWord = (before: string): string | null => {
  if (!/\.\s*$/.test(before)) return ''
  if (/\)\s*&?\.\s*$/.test(before)) return null
  const chain = /([@\w.&:]*?)&?\.\s*$/.exec(before)?.[1] ?? ''
  return (chain.split('.').pop() ?? '').replace(/^@+/, '').replace(/&$/, '')
}
const matchesModel = (receiver: string, model: string): boolean => {
  const s = snake(model)
  return receiver === s || receiver.endsWith(`_${s}`) || s.endsWith(`_${receiver}`)
}

// ---- the reader ---------------------------------------------------------------------------------------------------
const wantedRb = (f: string): boolean => !/(^|\/)(spec|test)\//.test(f) && (((f.startsWith('app/') || f.startsWith('lib/')) && /\.(rb|rake)$/.test(f)) || f === 'config/routes.rb')
export const railsReader: ProductReader = {
  name: 'rails',
  detect: (files) => files.includes('Gemfile') && files.includes('config/routes.rb') && files.some((f) => f.startsWith('app/models/')),
  wanted: wantedRb,
  read: (sources) => readRails(sources)
}

export function readMachines(sources: Map<string, string>): { machines: StateMachine[]; unattributed: number } {
  const files = [...sources.keys()].filter((f) => f !== 'config/routes.rb').sort()
  const parsed: ParsedMachine[] = []
  for (const f of files.filter((x) => x.startsWith('app/models/'))) {
    const src = sources.get(f)!
    if (/^\s*aasm\b/m.test(src)) parsed.push(...parseAasm(f, src))
  }
  // a concern's machine belongs to each model that includes it
  const includes = new Map<string, { model: string; file: string }[]>()
  for (const f of files.filter((x) => x.startsWith('app/models/') && !x.includes('/concerns/'))) {
    const src = sources.get(f)!
    const cls = /^\s*class\s+([\w:]+)/m.exec(src)?.[1]
    if (!cls) continue
    for (const m of src.matchAll(/^\s*include\s+([\w:]+)/gm)) includes.set(m[1], [...(includes.get(m[1]) ?? []), { model: cls, file: f }])
  }
  const machines: (StateMachine & { namespace: string | null; files: Set<string> })[] = []
  for (const p of parsed) {
    const owners = p.file.includes('/concerns/') ? includes.get(p.owner) ?? includes.get(p.owner.split('::').pop()!) ?? [{ model: p.owner.replace(/StateMachine$/, ''), file: p.file }] : [{ model: p.owner, file: p.file }]
    for (const o of owners) {
      machines.push({
        id: p.name ? `${o.model}:${p.name}` : o.model, model: o.model, name: p.name, namespace: p.namespace, column: p.column, file: p.file, line: p.line,
        states: p.states, events: p.events, triggers: [], writes: [], files: new Set([p.file, o.file])
      })
    }
  }
  const routes = sources.has('config/routes.rb') ? parseRoutes(sources.get('config/routes.rb')!) : []
  const byEvent = new Map<string, typeof machines>()
  for (const m of machines) for (const e of m.events) {
    for (const name of [e.name, ...(m.namespace ? [`${e.name}_${m.namespace}`] : [])]) byEvent.set(name, [...(byEvent.get(name) ?? []), m])
  }
  const names = [...byEvent.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[?!]/g, '\\$&'))
  let unattributed = 0
  if (!names.length) return { machines, unattributed }
  const call = new RegExp(`(?<![\\w:])(may_)?(${names.join('|')})(!|\\?)?(?![\\w?!:])`, 'g')
  const fire = /aasm(?:\(:\w+\))?\.fire!?\(\s*:(\w+)/g
  const columnWrite = (col: string): RegExp => new RegExp(`(update!?\\(\\s*${col}:|update_columns?\\(\\s*:?${col}\\b|update_attribute\\(\\s*:${col}\\b|\\b${col}\\s*=[^=~>])`)
  for (const file of files) {
    const src = sources.get(file)!
    const lines = src.split('\n')
    const ownMachines = machines.filter((m) => m.files.has(file))
    lines.forEach((line, idx) => {
      const code = line.replace(/#.*$/, '')
      if (!code.trim() || /^\s*(event|state|def)\s/.test(code)) return
      const found: { event: string; check: boolean; receiver: string | null; bang: boolean; fired: boolean; pos: number }[] = []
      for (const m of code.matchAll(call)) {
        const before = code.slice(0, m.index)
        const dotted = /\.\s*$/.test(before) || /&\.$/.test(before)
        const check = !!m[1] && m[3] === '?'
        if (!m[1] && m[3] === '?') continue // a state predicate (pending?), not an event
        const bang = m[3] === '!'
        // bare word without a bang and without a receiver is too common (fail, complete, cancel) to be a call
        if (!check && !bang && !dotted) continue
        if (m[1] && !dotted && !ownMachines.length) continue
        found.push({ event: m[2], check, receiver: dotted ? receiverWord(before) : '', bang, fired: false, pos: m.index })
      }
      for (const m of code.matchAll(fire)) found.push({ event: m[1], check: false, receiver: receiverWord(code.slice(0, m.index)), bang: true, fired: true, pos: m.index })
      for (const f of found) {
        const candidates = byEvent.get(f.event) ?? []
        if (!candidates.length) continue
        const receiver = f.receiver
        let target = receiver ? candidates.filter((m) => matchesModel(receiver, m.model)).sort((a, b) => snake(b.model).length - snake(a.model).length)[0] : undefined
        let basis: Basis = 'verified'
        if (!target && (f.receiver === '' || f.receiver === 'self')) target = candidates.find((m) => m.files.has(file))
        if (!target && f.receiver !== null && (f.bang || f.check) && candidates.length === 1) { target = candidates[0]; basis = 'inferred' }
        if (!target) { unattributed++; continue }
        if (!f.bang && !f.check && !f.receiver) continue
        const s = scopeAt(file, lines, idx)
        const kind = callerKind(file, s.method ? `${s.cls}#${s.method}` : s.cls, src)
        const ctl = controllerOf(file)
        const route = ctl && s.method ? routes.find((r) => r.controller === ctl && r.action === s.method) : undefined
        const event = target.namespace && f.event.endsWith(`_${target.namespace}`) && !target.events.some((e) => e.name === f.event) ? f.event.slice(0, -target.namespace.length - 1) : f.event
        target.triggers.push({
          event, call: code.trim(), at: { file, line: idx + 1 }, check: f.check, basis,
          caller: { kind, name: s.method ? `${s.cls}#${s.method}` : s.cls, route: route ? routeText(route) : null }, conditions: s.conditions
        })
      }
      // direct writes: on the model's own files (self / no receiver), or through a receiver named like the model
      for (const m of machines) {
        const w = columnWrite(m.column).exec(code)
        if (!w || /^\s*(state|aasm|enum|validates|scope)\b/.test(code) || /==/.test(code.slice(w.index, w.index + w[0].length + 2))) continue
        const receiver = receiverWord(code.slice(0, w.index))
        const own = m.files.has(file) && (!receiver || receiver === 'self')
        if (!own && !(receiver && matchesModel(receiver, m.model))) continue
        if (!own && /^app\/forms\//.test(file) && receiver === 'self') continue
        const s = scopeAt(file, lines, idx)
        m.writes.push({ text: code.trim(), at: { file, line: idx + 1 }, caller: s.method ? `${s.cls}#${s.method}` : s.cls })
      }
    })
  }
  return { machines: machines.map((m): StateMachine => ({ id: m.id, model: m.model, name: m.name, column: m.column, file: m.file, line: m.line, states: m.states, events: m.events, triggers: m.triggers, writes: m.writes })), unattributed }
}

// Services an action uses (Foo::Bar.new / .call / .perform_async), with where.
const SERVICE_CALL = /\b((?:[A-Z]\w*::)*[A-Z]\w*)\.(new|call|perform_async|perform_later|perform_in|perform_now)\b/g
function actionBody(lines: string[], method: string): { start: number; end: number } | null {
  const i = lines.findIndex((l) => new RegExp(`^\\s*def\\s+${method.replace(/[?!]/g, '\\$&')}\\b`).test(l))
  return i < 0 ? null : { start: i, end: blockEnd(lines, i) }
}
const fileOfClass = (cls: string, files: Set<string>): string | null => {
  const path = cls.split('::').map(snake).join('/')
  return ['app/services', 'app/jobs', 'app/workers', 'app/forms', 'app/models', 'lib'].map((d) => `${d}/${path}.rb`).find((f) => files.has(f))
    ?? [...files].find((f) => f.endsWith(`/${path}.rb`) && f.startsWith('app/')) ?? null
}

export function readRails(sources: Map<string, string>): ProductModel {
  const { machines, unattributed } = readMachines(sources)
  const routes = sources.has('config/routes.rb') ? parseRoutes(sources.get('config/routes.rb')!) : []
  const files = new Set(sources.keys())
  const nodes: Record<string, ProductNode> = {}
  const node = (id: string, name: string, file: string, line: number, parent: string | null, o: Partial<ProductNode> = {}): ProductNode => {
    const n: ProductNode = { id, name, nameFrom: 'component', nameAt: { file, line }, component: null, file, line, basis: 'verified', parent, children: [], ref: null, entry: null, flows: [], uses: [], navigates: [], purpose: null, hint: null, ...o }
    nodes[id] = n
    if (parent) nodes[parent].children.push(id)
    return n
  }
  node('app', 'App', 'config/routes.rb', 1, null)
  if (machines.length) node('area:flows', 'Business flows', machines[0].file, 1, 'app', { hint: `${machines.length} state machines read from AASM` })
  for (const m of machines) {
    node(`machine:${m.id}`, m.name ? `${m.model} (${m.name})` : m.model, m.file, m.line, 'area:flows', {
      component: m.model, machine: m.id,
      hint: `${m.states.length} states · ${m.events.length} events · ${m.triggers.filter((t) => !t.check).length} triggers`
    })
  }
  // controllers with routes, grouped by namespace (the first two folders)
  const byController = new Map<string, RailsRoute[]>()
  for (const r of routes) byController.set(r.controller, [...(byController.get(r.controller) ?? []), r])
  const eventsIn = (file: string, from: number, to: number): { m: StateMachine; t: MachineTrigger }[] =>
    machines.flatMap((m) => m.triggers.filter((t) => !t.check && t.at.file === file && t.at.line > from && t.at.line <= to).map((t) => ({ m, t })))
  for (const [ctl, rs] of [...byController].sort((a, b) => a[0].localeCompare(b[0]))) {
    const file = `app/controllers/${ctl}_controller.rb`
    const src = sources.get(file)
    if (!src) continue
    const lines = src.split('\n')
    const featureId = `ctl:${ctl}`
    const flows: ProductFlow[] = []
    for (const r of rs) {
      const body = actionBody(lines, r.action)
      if (!body) continue
      const steps: FlowStep[] = [
        { kind: 'call', label: routeText(r), at: { file: 'config/routes.rb', line: r.line }, basis: 'verified', note: null },
        { kind: 'handler', label: `${ctl.split('/').pop()}#${r.action}`, at: { file, line: body.start + 1 }, basis: 'verified', note: null }
      ]
      const fired = eventsIn(file, body.start, body.end)
      const seen = new Set<string>()
      for (let i = body.start; i < body.end; i++) {
        for (const c of lines[i].matchAll(SERVICE_CALL)) {
          if (seen.has(c[1]) || seen.size >= 4) continue
          const target = fileOfClass(c[1], files)
          if (!target || target.startsWith('app/models/')) continue
          seen.add(c[1])
          steps.push({ kind: 'handler', label: c[1], at: { file, line: i + 1 }, basis: 'verified', note: `defined in ${target}` })
          fired.push(...eventsIn(target, 0, Number.MAX_SAFE_INTEGER))
        }
      }
      const events = new Set<string>()
      for (const { m, t } of fired) {
        const key = `${m.id}.${t.event}`
        if (events.has(key)) continue
        events.add(key)
        steps.push({ kind: 'data', label: `${m.model} ${t.event}`, at: t.at, basis: t.basis, note: t.conditions.length ? `when ${t.conditions.map((x) => x.text).join(' · ')}` : null })
      }
      flows.push({ id: `${ctl}#${r.action}`, action: `${r.verb} ${r.path}`, via: null, steps, files: [...new Set(steps.flatMap((s) => (s.at ? [s.at.file] : [])))], fns: [], calls: 0 })
    }
    if (!flows.length) continue
    const folder = folderGroups(nodes, 'app', 'area:', foldersOf(ctl), { file, line: 1 })
    node(featureId, ctl.split('/').pop()!.split('_').join(' '), file, 1, folder, { component: ctl, flows, hint: `${flows.length} route${flows.length === 1 ? '' : 's'}` })
  }
  tidyGroups(nodes, 'app')
  const notes = unattributed ? [`${unattributed} event calls could not be tied to one state machine (receiver not named like a model)`] : []
  return { reader: 'rails', root: 'app', nodes, skipped: [], notes, machines: Object.fromEntries(machines.map((m) => [m.id, m])) }
}

// Flow docs regroup features: a feature moves under the doc area that cites its own file (top-level doc folders:
// lms, customer-ids …). Its folder path comes with it, so the area keeps the same parent-child shape as the code.
// - Own file only: a controller's file, or a state machine's file. Files its flows merely touch do not count:
//   docs cite shared models, and counting those pulled almost every controller into one area.
// - Applied on every open, so the stored model stays the code's.
export function attachDocAreas(m: ProductModel, anchors: { doc: string; file: string }[]): ProductModel {
  const areasOf = new Map<string, Map<string, number>>()
  for (const a of anchors) {
    if (!a.doc.includes('/')) continue
    const area = a.doc.split('/')[0]
    const v = areasOf.get(a.file) ?? new Map<string, number>()
    v.set(area, (v.get(area) ?? 0) + 1)
    areasOf.set(a.file, v)
  }
  if (!areasOf.size) return m
  const nodes: Record<string, ProductNode> = Object.fromEntries(Object.entries(m.nodes).map(([id, n]) => [id, { ...n, children: [...n.children] }]))
  const ownFile = (n: ProductNode): string => (n.machine ? m.machines?.[n.machine]?.file ?? n.file : n.file)
  for (const n of Object.values(m.nodes)) {
    if (!n.parent || isGroup(n)) continue
    const best = [...(areasOf.get(ownFile(n)) ?? [])].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
    if (!best) continue
    const areaId = `doc:${best[0]}`
    if (!nodes[areaId]) {
      nodes[areaId] = groupNode(areaId, best[0].split('-').join(' '), m.root, { file: n.file, line: 1 }, 'from the flow docs')
      nodes[m.root].children.unshift(areaId)
    }
    const old = nodes[n.parent]
    old.children = old.children.filter((c) => c !== n.id)
    const folder = n.machine ? areaId : folderGroups(nodes, areaId, `${areaId}/`, foldersOf(n.component ?? ''), { file: n.file, line: 1 })
    nodes[n.id] = { ...nodes[n.id], parent: folder }
    nodes[folder].children.push(n.id)
  }
  tidyGroups(nodes, m.root)
  return { ...m, nodes }
}

// ---- Groups -----------------------------------------------------------------------------------------------------
// Features sit in a folder tree (api › internal › admin), one group per folder, so every level stays readable.
// - A folder holding only one folder is merged into it ("api › public › lms").
// - A level with more than MAX_PER_LEVEL items is split: first by the names' first word ("merchant …"),
//   then into name ranges ("account … customer").
// - Groups left empty (their features moved to a doc area) go.
export const MAX_PER_LEVEL = 20
const isGroup = (n: ProductNode): boolean => n.id.startsWith('area:') || n.id.startsWith('doc:')
const words = (s: string): string => s.split('_').join(' ')
// The folders above a controller: api/internal/admin/foo → api, internal, admin. Top-level ones share one group.
const foldersOf = (component: string): string[] => (component.includes('/') ? component.split('/').slice(0, -1) : ['(top)'])
function groupNode(id: string, name: string, parent: string, at: { file: string; line: number }, hint: string): ProductNode {
  return { id, name, nameFrom: 'component', nameAt: at, component: null, file: at.file, line: at.line, basis: 'verified', parent, children: [], ref: null, entry: null, flows: [], uses: [], navigates: [], purpose: null, hint }
}
// The group for a folder path under top, made as needed. prefix: the id start of groups made here (area:, doc:lms/).
function folderGroups(nodes: Record<string, ProductNode>, top: string, prefix: string, folders: string[], at: { file: string; line: number }): string {
  let parent = top
  folders.forEach((f, i) => {
    const path = folders.slice(0, i + 1).join('/')
    const id = `${prefix}${path}`
    if (!nodes[id]) {
      nodes[id] = groupNode(id, f === '(top)' ? 'Top-level routes' : words(f), parent, at, path === '(top)' ? 'controllers outside any folder' : `app/controllers/${path}`)
      nodes[parent].children.push(id)
    }
    parent = id
  })
  return parent
}
function tidyGroups(nodes: Record<string, ProductNode>, root: string): void {
  const prune = (id: string): void => {
    for (const c of [...nodes[id].children]) prune(c)
    const n = nodes[id]
    if (id === root || !isGroup(n) || n.children.length) return
    nodes[n.parent!].children = nodes[n.parent!].children.filter((c) => c !== id)
    delete nodes[id]
  }
  const merge = (id: string): void => {
    for (const c of [...nodes[id].children]) {
      let g = nodes[c]
      while (g.parent !== root && isGroup(g) && g.children.length === 1) {
        const only = nodes[g.children[0]]
        nodes[only.id] = { ...only, name: isGroup(only) ? `${g.name} › ${only.name}` : only.name, parent: g.parent }
        const p = nodes[g.parent!]
        p.children = p.children.map((x) => (x === g.id ? only.id : x))
        delete nodes[g.id]
        g = nodes[only.id]
      }
      merge(g.id)
    }
  }
  const cap = (id: string): void => {
    const n = nodes[id]
    const add = (gid: string, name: string, kids: string[], hint: string): void => {
      nodes[gid] = groupNode(gid, name, id, { file: nodes[kids[0]].file, line: 1 }, hint)
      nodes[gid].children = kids
      for (const k of kids) nodes[k] = { ...nodes[k], parent: gid }
      n.children = [...n.children.filter((c) => !kids.includes(c)), gid]
    }
    if (n.children.length > MAX_PER_LEVEL) {
      const byWord = new Map<string, string[]>()
      for (const c of n.children) if (!isGroup(nodes[c])) { const w = nodes[c].name.split(' ')[0]; byWord.set(w, [...(byWord.get(w) ?? []), c]) }
      for (const [w, kids] of [...byWord].sort((a, b) => b[1].length - a[1].length)) {
        if (n.children.length <= MAX_PER_LEVEL) break
        if (kids.length < 2 || kids.length === n.children.length) continue // a word group holding everything splits nothing
        add(`${id}~${w}`, `${w} …`, kids, `${kids.length} named ${w}`)
      }
    }
    if (n.children.length > MAX_PER_LEVEL) {
      // folders stay as they are and only loose features go into ranges, unless the folders alone are too many
      const folders = n.children.filter((c) => isGroup(nodes[c]))
      const room = MAX_PER_LEVEL - folders.length
      const loose = room >= 2 ? n.children.filter((c) => !isGroup(nodes[c])) : n.children
      const sorted = [...loose].sort((a, b) => nodes[a].name.localeCompare(nodes[b].name))
      const count = Math.min(room >= 2 ? room : MAX_PER_LEVEL, Math.ceil(sorted.length / MAX_PER_LEVEL))
      const size = Math.ceil(sorted.length / count)
      n.children = room >= 2 ? folders : []
      for (let i = 0; i < sorted.length; i += size) {
        const kids = sorted.slice(i, i + size)
        n.children.push(...kids)
        add(`${id}~${i / size}`, `${nodes[kids[0]].name} … ${nodes[kids[kids.length - 1]].name}`, kids, `${kids.length} by name`)
      }
    }
    for (const c of n.children) if (isGroup(nodes[c])) cap(c)
  }
  prune(root)
  merge(root)
  cap(root)
}
