// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename } from './path'
import type { WeightedLink } from './graph'
import { kindOf, type Kind, type MapEntity, type ProjectMap } from './project-map'
import type { DocsMeta } from '../main/flows'

// Map β zoom levels (SIGNOFF-51): one project graph, seen like map zoom levels.
// - file → module → area → project. Task level: the task's files; each level out groups them coarser.
// - Pure: main reads git, the graph and the docs, then calls this. Only the current view's boxes go to the window.

export const LEVELS = ['task', 'module', 'area', 'project'] as const
export type Level = (typeof LEVELS)[number]
// What a view is centred on: the task, or a region the user zoomed into.
export type Focus = { kind: 'task' } | { kind: 'area'; name: string } | { kind: 'module'; name: string }
export type Zoom = { level: Level; focus: Focus; page: number }
export const PAGE = 40 // most boxes in one view; past it, one of them is "+N more"

// Module rule: the file's folder, capped to its first MODULE_DEPTH folders. A file at the repo root: ".".
// ("app/services/lms/orders/x.rb" -> "app/services/lms", "src/main/x.ts" -> "src/main")
export const MODULE_DEPTH = 3
export function folderModule(file: string): string {
  const dirs = file.split('/').slice(0, -1)
  return dirs.length ? dirs.slice(0, MODULE_DEPTH).join('/') : '.'
}

// Folder fallback for an area: the first folder under app/<type>/ ("app/services/lms/x.rb" -> "lms");
// else the top-level folder ("lib/x.rb" -> "lib", "app/services/x.rb" -> "app"); a root file: ".".
export function folderArea(file: string): string {
  const typed = /^app\/[^/]+\/([^/]+)\//.exec(file)
  if (typed) return typed[1]
  const dirs = file.split('/').slice(0, -1)
  return dirs.length ? dirs[0] : '.'
}

// A doc's area: its top-level folder in the docs folder ("lms/orders/CLAUDE.md" -> "lms"). A doc at the top: none.
export const docArea = (doc: string): string | null => (doc.includes('/') ? doc.split('/')[0] : null)

// Anchors that point into this repo, with repo-relative files. Same rules as Claude Docs' scripts/anchors.py:
// - docs-meta.json repos with prefixes: an anchor belongs to the first repo whose prefix it starts with; a path that
//   starts with "<repo name>/" is relative to the folder above the repo. Anchors under no prefix are skipped.
//   This repo is the meta repo named like its main checkout's folder; with none so named, no anchor is its.
// - No such meta: every anchor is taken as this repo's ("<repo folder>/" stripped); unknown files drop out later,
//   when only the repo's files are placed.
export type RepoAnchor = { doc: string; file: string }
export function anchorsOfRepo(anchors: { doc: string; file: string }[], meta: DocsMeta, repo: string): RepoAnchor[] {
  const name = basename(repo)
  const scoped = Object.entries(meta.repos ?? {}).filter(([, r]) => r.prefixes?.length)
  const strip = (file: string, n: string): string => (file.startsWith(`${n}/`) ? file.slice(n.length + 1) : file)
  if (!scoped.length) return anchors.map((a) => ({ doc: a.doc, file: strip(a.file, name) }))
  return anchors.flatMap((a) => {
    const owner = scoped.find(([, r]) => r.prefixes!.some((p) => a.file.startsWith(p)))
    return owner && owner[0] === name ? [{ doc: a.doc, file: strip(a.file, name) }] : []
  })
}

// Where a file sits. basis: docs (a flow doc anchors it), inferred (its module's documented files mostly belong to
// one area), folder (not documented: the folder rule).
export type Basis = 'docs' | 'inferred' | 'folder'
export type Place = { module: string; area: string; basis: Basis }

// Places every file.
// - Anchored by several areas: the area with the most anchors on it; a tie goes to the area first by name.
// - Not anchored: the area more than half of its module's anchored files have (inferred); else the folder rule.
export function placeFiles(files: string[], anchors: RepoAnchor[]): Map<string, Place> {
  const known = new Set(files)
  const votes = new Map<string, Map<string, number>>()
  for (const a of anchors) {
    const area = docArea(a.doc)
    if (!area || !known.has(a.file)) continue
    const v = votes.get(a.file) ?? new Map<string, number>()
    v.set(area, (v.get(area) ?? 0) + 1)
    votes.set(a.file, v)
  }
  const documented = new Map([...votes].map(([file, v]) => [file, top(v)]))
  const byModule = new Map<string, Map<string, number>>()
  for (const [file, area] of documented) {
    const m = byModule.get(folderModule(file)) ?? new Map<string, number>()
    m.set(area, (m.get(area) ?? 0) + 1)
    byModule.set(folderModule(file), m)
  }
  const out = new Map<string, Place>()
  for (const file of files) {
    const module = folderModule(file)
    const area = documented.get(file)
    if (area) { out.set(file, { module, area, basis: 'docs' }); continue }
    const near = byModule.get(module)
    const lead = near ? top(near) : null
    const total = near ? [...near.values()].reduce((s, n) => s + n, 0) : 0
    if (lead && near!.get(lead)! * 2 > total) out.set(file, { module, area: lead, basis: 'inferred' })
    else out.set(file, { module, area: folderArea(file), basis: 'folder' })
  }
  return out
}
const top = (counts: Map<string, number>): string => [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]

// ---- views ------------------------------------------------------------------------------------------------------
export type BoxKind = 'file' | 'module' | 'area'
export type RegionLink = { key: string; label: string; weight: number; out: boolean } // out: this region refers to it
export type ZoomBox = {
  key: string; kind: BoxKind; label: string; area: string; module: string | null
  files: number; taskFiles: string[]; here: boolean // here: holds a task file ("You are here")
  fileKind: Kind | null // a file box's kind from its path (the canvas orders kinds left to right); null for a region
  basis: Record<Basis, number>; topFiles: { file: string; refs: number }[]; docs: { doc: string; anchors: number }[]; links: RegionLink[]
}
export type ZoomView = {
  zoom: Zoom; boxes: ZoomBox[]; links: WeightedLink[]; total: number; more: { count: number; page: number } | null
  crumbs: { area: string | null; module: string | null }; documented: boolean
}
const TOP_FILES = 8
const TASK_FILES = 20
const DOCS = 5
const REGION_LINKS = 12

// The boxes of one view, at most PAGE.
// - Grain: task → files, module → modules, area and project → areas.
// - Seeds: the focus's files at that grain (task: the task's files; area / module: the files in it). Project: every area.
// - Then the regions the seeds link to, most references first. Links between regions are summed graph references.
// - Paging: past PAGE, PAGE - 1 boxes per page and a "+N more" box that opens the next page.
export function zoomView(o: { places: Map<string, Place>; links: WeightedLink[]; anchors: RepoAnchor[]; task: string[]; zoom: Zoom }): ZoomView {
  const { places, zoom } = o
  const grain: BoxKind = zoom.level === 'task' ? 'file' : zoom.level === 'module' ? 'module' : 'area'
  const keyOf = (f: string): string => (grain === 'file' ? f : grain === 'module' ? places.get(f)!.module : places.get(f)!.area)
  const files = [...places.keys()]
  const task = new Set(o.task.filter((f) => places.has(f)))
  const inFocus = (f: string): boolean => {
    const p = places.get(f)!
    if (zoom.focus.kind === 'task') return task.has(f)
    return zoom.focus.kind === 'area' ? p.area === zoom.focus.name : p.module === zoom.focus.name
  }
  const members = new Map<string, string[]>()
  for (const f of files) members.set(keyOf(f), [...(members.get(keyOf(f)) ?? []), f])
  const pair = new Map<string, number>() // "a\nb": references from region a to region b
  const refs = new Map<string, number>() // file: references in and out, for top files
  for (const l of o.links) {
    if (!places.has(l.from) || !places.has(l.to)) continue
    for (const f of [l.from, l.to]) refs.set(f, (refs.get(f) ?? 0) + l.weight)
    const a = keyOf(l.from)
    const b = keyOf(l.to)
    if (a !== b) pair.set(`${a}\n${b}`, (pair.get(`${a}\n${b}`) ?? 0) + l.weight)
  }
  const keyLinks = [...pair].map(([k, weight]) => {
    const [from, to] = k.split('\n')
    return { from, to, weight }
  })
  const here = (k: string): boolean => members.get(k)!.some((f) => task.has(f))
  const bySize = (a: string, b: string): number => Number(here(b)) - Number(here(a)) || members.get(b)!.length - members.get(a)!.length || a.localeCompare(b)
  let ordered: string[]
  if (zoom.level === 'project') ordered = [...members.keys()].sort(bySize)
  else {
    const seeds = new Set(files.filter(inFocus).map(keyOf))
    const score = new Map<string, number>()
    for (const l of keyLinks) {
      const other = seeds.has(l.from) && !seeds.has(l.to) ? l.to : seeds.has(l.to) && !seeds.has(l.from) ? l.from : null
      if (other) score.set(other, (score.get(other) ?? 0) + l.weight)
    }
    ordered = [...[...seeds].sort(bySize), ...[...score].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k)]
  }
  const per = ordered.length > PAGE ? PAGE - 1 : PAGE
  const page = Math.max(0, Math.min(zoom.page, Math.ceil(ordered.length / per) - 1))
  const shown = ordered.slice(page * per, page * per + per)
  const rest = ordered.length - (page * per + shown.length)
  const on = new Set(shown)
  const anchorsOn = new Map<string, Map<string, number>>()
  for (const a of o.anchors) {
    if (!places.has(a.file)) continue
    const m = anchorsOn.get(a.file) ?? new Map<string, number>()
    m.set(a.doc, (m.get(a.doc) ?? 0) + 1)
    anchorsOn.set(a.file, m)
  }
  const label = (k: string): string => (grain === 'file' ? basename(k) : k)
  const boxes = shown.map((key): ZoomBox => {
    const fs = members.get(key)!
    const basis: Record<Basis, number> = { docs: 0, inferred: 0, folder: 0 }
    const areas = new Map<string, number>()
    const docs = new Map<string, number>()
    for (const f of fs) {
      const p = places.get(f)!
      basis[p.basis]++
      areas.set(p.area, (areas.get(p.area) ?? 0) + 1)
      for (const [doc, n] of anchorsOn.get(f) ?? []) docs.set(doc, (docs.get(doc) ?? 0) + n)
    }
    const links = keyLinks.filter((l) => l.from === key || l.to === key)
      .map((l) => ({ key: l.from === key ? l.to : l.from, label: label(l.from === key ? l.to : l.from), weight: l.weight, out: l.from === key }))
      .sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key)).slice(0, REGION_LINKS)
    return {
      key, kind: grain, label: label(key), area: top(areas), module: grain === 'area' ? null : places.get(fs[0])!.module,
      files: fs.length, taskFiles: fs.filter((f) => task.has(f)).sort().slice(0, TASK_FILES), here: here(key), fileKind: grain === 'file' ? kindOf(key) : null, basis,
      topFiles: fs.map((file) => ({ file, refs: refs.get(file) ?? 0 })).sort((a, b) => b.refs - a.refs || a.file.localeCompare(b.file)).slice(0, TOP_FILES),
      docs: [...docs].map(([doc, anchors]) => ({ doc, anchors })).sort((a, b) => b.anchors - a.anchors || a.doc.localeCompare(b.doc)).slice(0, DOCS),
      links
    }
  })
  return {
    zoom: { ...zoom, page }, boxes, links: keyLinks.filter((l) => on.has(l.from) && on.has(l.to)), total: ordered.length,
    more: rest > 0 ? { count: rest, page: page + 1 } : null, crumbs: crumbsOf(zoom.focus, places), documented: o.anchors.some((a) => places.has(a.file))
  }
}

// The breadcrumb's area and module for a focus. An area focus has no module; the task has neither.
function crumbsOf(focus: Focus, places: Map<string, Place>): ZoomView['crumbs'] {
  if (focus.kind === 'area') return { area: focus.name, module: null }
  if (focus.kind !== 'module') return { area: null, module: null }
  const areas = new Map<string, number>()
  for (const p of places.values()) if (p.module === focus.name) areas.set(p.area, (areas.get(p.area) ?? 0) + 1)
  return { area: areas.size ? top(areas) : null, module: focus.name }
}

// Zooming in on a box (double-click): the box becomes the focus one level in. A file box has nothing further in.
export function zoomInto(level: Level, box: { kind: BoxKind; key: string }): Zoom | null {
  if (box.kind === 'area') return { level: level === 'project' ? 'area' : 'module', focus: { kind: 'area', name: box.key }, page: 0 }
  if (box.kind === 'module') return { level: 'task', focus: { kind: 'module', name: box.key }, page: 0 }
  return null
}

// One level out keeps the focus when that level can centre on it (a module focus becomes its area's focus at Area).
export function zoomOut(z: Zoom, area: string | null): Zoom | null {
  const i = LEVELS.indexOf(z.level)
  if (i === LEVELS.length - 1) return null
  const level = LEVELS[i + 1]
  const focus: Focus = z.focus.kind === 'module' && level !== 'module' ? (area ? { kind: 'area', name: area } : { kind: 'task' }) : z.focus
  return { level, focus, page: 0 }
}
// One level in keeps the focus (every level can centre on the task, an area or a module).
export function zoomIn(z: Zoom): Zoom | null {
  const i = LEVELS.indexOf(z.level)
  if (i === 0) return null
  return { level: LEVELS[i - 1], focus: z.focus, page: 0 }
}

// ---- the task level --------------------------------------------------------------------------------------------
// The task's part of the stored map: entities on the task's files or their direct graph neighbours, or recorded by
// the task's sessions. Task files first; PAGE per page.
export function taskMap(m: ProjectMap, o: { task: string[]; near: string[]; sessions: string[]; page: number }): { map: ProjectMap; total: number; page: number; more: number } {
  const task = new Set(o.task)
  const near = new Set(o.near)
  const sessions = new Set(o.sessions)
  const all = m.entities.filter((e) => task.has(e.file) || near.has(e.file) || (!!e.session_id && sessions.has(e.session_id)))
    .sort((a, b) => Number(task.has(b.file)) - Number(task.has(a.file)))
  const per = all.length > PAGE ? PAGE - 1 : PAGE
  const page = Math.max(0, Math.min(o.page, Math.ceil(all.length / per) - 1))
  const entities = all.slice(page * per, page * per + per)
  return { map: onlyEntities(m, entities), total: all.length, page, more: Math.max(0, all.length - (page * per + entities.length)) }
}

// The map cut down to some of its entities, with what hangs off them.
export function onlyEntities(m: ProjectMap, entities: MapEntity[]): ProjectMap {
  const ids = new Set(entities.map((e) => e.id))
  return {
    repo: m.repo, entities,
    links: m.links.filter((l) => ids.has(l.from_id) && ids.has(l.to_id)),
    properties: m.properties.filter((p) => ids.has(p.entity_id)),
    traces: m.traces.filter((t) => t.steps.every((s) => ids.has(s.entity))),
    comments: m.comments.filter((c) => ids.has(c.entity_id))
  }
}

// Files one reference away from the task's files (either direction), not in the task.
export function nearFiles(links: WeightedLink[], task: string[]): string[] {
  const t = new Set(task)
  const out = new Set<string>()
  for (const l of links) {
    if (t.has(l.from) && !t.has(l.to)) out.add(l.to)
    if (t.has(l.to) && !t.has(l.from)) out.add(l.from)
  }
  return [...out].sort()
}
