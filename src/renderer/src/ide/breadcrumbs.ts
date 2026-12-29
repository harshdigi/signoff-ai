// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// The symbols around a line (0-based), outermost first: class, then method. From a language server's
// documentSymbol answer; a flat answer (no children) gives the innermost symbol holding the line, still in order.
export type TrailSymbol = { name: string; range: { start: { line: number }; end: { line: number } }; children?: TrailSymbol[] }
const MAX_DEPTH = 6

export function symbolTrail(symbols: TrailSymbol[], line: number): string[] {
  const holding = (list: TrailSymbol[]): TrailSymbol[] =>
    list.filter((s) => s.range.start.line <= line && line <= s.range.end.line)
      .sort((a, b) => (b.range.end.line - b.range.start.line) - (a.range.end.line - a.range.start.line)) // widest first
  const out: string[] = []
  let level = holding(symbols)
  while (level.length && out.length < MAX_DEPTH) {
    const flat = level.every((s) => !s.children?.length)
    if (flat) return [...out, ...level.map((s) => s.name)].slice(0, MAX_DEPTH)
    out.push(level[0].name)
    level = holding(level[0].children ?? [])
  }
  return out
}
