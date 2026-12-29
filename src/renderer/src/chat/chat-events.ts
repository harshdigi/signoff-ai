// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// The open chat's events, kept bounded (ChatPanel draws them):
// - at most `keep` events; KEEP_EVENTS until you press Load earlier, then as many as you loaded;
// - trimmed from the start, at the next message you sent, so a turn keeps its tool calls under its prompt;
//   a single turn longer than `keep` is cut inside it;
// - more: older events exist (shown as Load earlier). Switching session starts again from KEEP_EVENTS.
export const KEEP_EVENTS = 500
export const CHAT_PAGE = 400 // events added by one Load earlier

type Ev = Record<string, unknown>
export type ChatEvents = { events: Ev[]; more: boolean; keep: number }

export const EMPTY_CHAT: ChatEvents = { events: [], more: false, keep: KEEP_EVENTS }

const isPrompt = (e: Ev): boolean => e.type === 'prompt' && !e.parent_tool_use_id

export function trimToKeep(events: Ev[], keep: number): { events: Ev[]; trimmed: boolean } {
  if (events.length <= keep) return { events, trimmed: false }
  const cut = events.length - keep
  let at = cut
  while (at < events.length && !isPrompt(events[at])) at++
  return { events: events.slice(at < events.length ? at : cut), trimmed: true }
}

// New events, all at once (one copy for a batch).
export function appendEvents(c: ChatEvents, arriving: Ev[]): ChatEvents {
  if (!arriving.length) return c
  const t = trimToKeep([...c.events, ...arriving], c.keep)
  return { ...c, events: t.events, more: c.more || t.trimmed }
}

// The chat's end, as main returned it (first view, or after Load earlier with a larger keep).
export function loadedEvents(events: Ev[], more: boolean, keep: number): ChatEvents {
  const t = trimToKeep(events, keep)
  return { events: t.events, more: more || t.trimmed, keep }
}

// How many events Load earlier asks main for.
export const earlierCount = (c: ChatEvents): number => c.events.length + CHAT_PAGE
