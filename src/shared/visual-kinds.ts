// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Visual blocks (SIGNOFF-61): a fenced block whose language is one of these is drawn by the app, not shown as code.
// - This file is all the window loads at start. The checks and the drawing code are their own chunk (visual-blocks.ts).
// - In a terminal the same fence is plain JSON, so it still reads.
// Three levels, cheapest first (SIGNOFF-61):
//   0. the app upgrades plain Markdown itself (shared/markdown-upgrades.ts): Claude writes nothing extra;
//   1. described visuals: every kind below but `live`. Claude writes a small spec, the app draws it;
//   2. `live`: a page Claude wrote, shown in a sealed frame. Costly, so only when the user asks.
export const VISUAL_KINDS = ['flow', 'walkthrough', 'compare', 'chart', 'stats', 'timeline', 'steps', 'changemap', 'callout', 'mermaid', 'live'] as const
export type VisualKind = (typeof VISUAL_KINDS)[number]
export const isVisualKind = (fence: string | null | undefined): fence is VisualKind => (VISUAL_KINDS as readonly string[]).includes(fence ?? '')

// What a block is called in the app's own words.
export const KIND_NAME: Record<VisualKind, string> = {
  flow: 'Flow', walkthrough: 'Walkthrough', compare: 'Comparison', chart: 'Chart', stats: 'Numbers', timeline: 'Timeline',
  steps: 'Checklist', changemap: 'Change map', callout: 'Callout', mermaid: 'Diagram', live: 'Live visual'
}

// Whether a fenced block is closed: its last line is a fence of the same character, at least as long as the first.
// - block: the block as written, from its opening fence to where the parser ended it.
// - An open fence at the end of a reply that is still arriving is not drawn yet.
const FENCE = /^[\s>]*(`{3,}|~{3,})/
export function fenceClosed(block: string): boolean {
  const lines = block.replace(/\s+$/, '').split('\n')
  const open = FENCE.exec(lines[0])
  if (!open || lines.length < 2) return false
  const close = /^[\s>]*(`{3,}|~{3,})\s*$/.exec(lines[lines.length - 1])
  return !!close && close[1][0] === open[1][0] && close[1].length >= open[1].length
}

// Whether a reply already holds a visual block (its Visualize button is then left out).
export const hasVisual = (text: string): boolean => new RegExp(`^[\\s>]*(?:\`{3,}|~{3,})\\s*(?:${VISUAL_KINDS.join('|')})\\s*$`, 'm').test(text)

// ---- messages the app puts in the chat box (never sent by itself) ------------------------------------------------
const QUOTE_MAX = 60
// The Visualize button on a reply. Not the newest reply: its first words are quoted so Claude knows which one.
export function visualizeAsk(reply: string, newest: boolean): string {
  const ask = 'as a visual (flow / compare / chart, whichever fits).'
  if (newest) return `Show the reply above ${ask}`
  const first = reply.trim().split('\n')[0].replace(/^[#>\s-]+/, '').replace(/[`*]/g, '').slice(0, QUOTE_MAX).trim()
  return `Show your reply that starts "${first}" ${ask}`
}
// "Make it interactive" on a reply: a live visual, which costs far more to write, so only on this request.
export function interactiveAsk(reply: string, newest: boolean): string {
  return visualizeAsk(reply, newest).replace('as a visual (flow / compare / chart, whichever fits).', 'as a live visual I can click through (a `live` block; use the kit so its parts can be selected).')
}
// "Redraw as a visual" under an ASCII drawing.
export const redrawAsk = (drawing: string): string => `Redraw the ASCII diagram that starts "${drawing.trim().split('\n')[0].trim().slice(0, QUOTE_MAX)}" as a visual block (flow or compare, whichever fits), with a detail for each part.`
// "Ask Claude" on a visual, or on one part of it. The user finishes the sentence.
export const aboutAsk = (title: string, part: string | null): string => (part ? `About "${part}" in "${title}": ` : `About "${title}": `)

// A visual's id inside its session: its kind and what was written. The same block keeps its comments when the chat
// is opened again; two identical blocks in one session share them.
export function visualId(kind: VisualKind, source: string): string {
  let h = 0x811c9dc5
  for (const ch of `${kind}\n${source}`) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0
  return `${kind}-${h.toString(36)}`
}

// "Ask Claude to fix" on a block that could not be drawn. place: "your reply above", "your plan", a doc's name.
export function fixAsk(kind: VisualKind, place: string, problems: string[]): string {
  return `The ${kind} block in ${place} cannot be drawn: ${problems.join('; ')}. Send it again, corrected.`
}
