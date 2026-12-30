// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, readFileSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { slashed } from '../../shared/system-paths'
import { describe, expect, it } from 'vitest'

// The window's entry chunk must not hold the editor platform or the map (SIGNOFF-60: 16.8 MB became about 1 MB).
// A static import of either from anything the entry reaches statically puts it back. The files are read as text.
const SRC = resolve(__dirname, '../../renderer/src')
const HEAVY = /^(monaco-editor|@codingame\/|@xyflow\/|elkjs|mermaid)/
const STATIC = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g

function fileOf(from: string, spec: string): string | null {
  const base = spec.startsWith('@renderer/') ? join(SRC, spec.slice(10)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null
  if (!base) return null // a package
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((p) => /\.tsx?$/.test(p) && existsSync(p)) ?? null
}

// Every heavy package the entry reaches through static value imports, with the file that imports it.
function heavyInEntry(entry: string): string[] {
  const seen = new Set<string>()
  const found: string[] = []
  const visit = (file: string): void => {
    if (seen.has(file)) return
    seen.add(file)
    for (const m of readFileSync(file, 'utf8').matchAll(STATIC)) {
      const [, typeOnly, spec] = m
      if (typeOnly) continue
      if (HEAVY.test(spec) && !/\?(url|raw)$/.test(spec)) found.push(`${file.slice(SRC.length + 1)} -> ${spec}`)
      const next = fileOf(file, spec.replace(/\?.*$/, ''))
      if (next) visit(next)
    }
  }
  visit(entry)
  return found
}

describe('the window entry chunk', () => {
  it('reaches no editor platform or map package through static imports', () => {
    expect(heavyInEntry(join(SRC, 'main.tsx'))).toEqual([])
  })
  it('finds them where they are meant to be: behind the lazy editor and map files', () => {
    expect(heavyInEntry(join(SRC, 'ide/editor-platform.ts')).length).toBeGreaterThan(0)
    expect(heavyInEntry(join(SRC, 'ide/FileView.tsx')).length).toBeGreaterThan(0)
    expect(heavyInEntry(join(SRC, 'ide/ProjectMap.tsx')).some((x) => x.includes('@xyflow/'))).toBe(true)
  })
  // Visual blocks (SIGNOFF-61): the window loads only their shell. The checks, the card and every drawing are one
  // chunk loaded by the first block; the flow (React Flow, shared with the Map) and Mermaid are chunks of their own.
  it('visual blocks cost the entry only their shell', () => {
    const lazy = (file: string): string[] => [...readFileSync(join(SRC, file), 'utf8').matchAll(/lazy\(\(\) => import\('([^']+)'\)\)/g)].map((m) => m[1])
    expect(lazy('visuals/VisualBlock.tsx')).toEqual(['./BlockBody'])
    expect(lazy('visuals/BlockBody.tsx')).toEqual(['./Flow', './Mermaid', './Live'])
    expect(heavyInEntry(join(SRC, 'visuals/BlockBody.tsx'))).toEqual([])
    expect(heavyInEntry(join(SRC, 'visuals/Flow.tsx')).some((x) => x.includes('@xyflow/'))).toBe(true)
    expect(readFileSync(join(SRC, 'visuals/Mermaid.tsx'), 'utf8')).toContain("await import('mermaid')")
    // What the entry does reach of the blocks: the shell, the picture, the Markdown upgrades, and two small shared files.
    const reached = (entry: string): string[] => { const seen = new Set<string>(); const visit = (file: string): void => { if (seen.has(file)) return; seen.add(file); for (const m of readFileSync(file, 'utf8').matchAll(STATIC)) { const next = m[1] ? null : fileOf(file, m[2].replace(/\?.*$/, '')) ?? (m[2].startsWith('.') ? [resolve(dirname(file), m[2]) + '.ts', resolve(dirname(file), m[2]) + '.tsx'].find((p) => existsSync(p)) ?? null : null); if (next) visit(next) } }; visit(entry); return [...seen] }
    const fromEntry = reached(join(SRC, 'main.tsx')).map((f) => slashed(f)).filter((f) => f.includes('/visuals/') || /shared\/(visual|live|markdown)/.test(f)).map((f) => f.slice(resolve(SRC, '../..').length + 1)).sort()
    expect(fromEntry).toEqual(['renderer/src/visuals/LocalImage.tsx', 'renderer/src/visuals/MdUpgrades.tsx', 'renderer/src/visuals/VisualBlock.tsx', 'renderer/src/visuals/scope.ts', 'shared/markdown-upgrades.ts', 'shared/visual-comments.ts', 'shared/visual-kinds.ts'])
  })
})
