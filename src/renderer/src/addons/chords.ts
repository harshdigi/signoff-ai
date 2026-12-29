// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Keyboard chords for keys.bind: "cmd+shift+h", "ctrl+alt+k", "mod+k" (mod = cmd). One key, any modifiers.
export type Chord = { meta: boolean; ctrl: boolean; alt: boolean; shift: boolean; key: string }
export type KeyLike = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }

const MODS: Record<string, keyof Omit<Chord, 'key'>> = { cmd: 'meta', meta: 'meta', mod: 'meta', ctrl: 'ctrl', control: 'ctrl', alt: 'alt', option: 'alt', opt: 'alt', shift: 'shift' }

export function parseChord(text: string): Chord {
  const parts = text.toLowerCase().split('+').map((p) => p.trim())
  const key = parts.pop()
  if (!key || MODS[key]) throw new Error(`bad key chord "${text}": it needs a key, like cmd+shift+h`)
  const c: Chord = { meta: false, ctrl: false, alt: false, shift: false, key }
  for (const p of parts) {
    if (!MODS[p]) throw new Error(`bad key chord "${text}": unknown modifier ${p}`)
    c[MODS[p]] = true
  }
  return c
}

// A chord an add-on may bind: with cmd, ctrl or alt. A bare key (or shift + key) is what you type into a message;
// an add-on bound to those would see, and swallow, your typing.
export function parseAddonChord(text: string): Chord {
  const c = parseChord(text)
  if (!c.meta && !c.ctrl && !c.alt) throw new Error(`bad key chord "${text}": an add-on's shortcut needs cmd, ctrl or alt`)
  return c
}

export const matchChord = (c: Chord, e: KeyLike): boolean =>
  e.key.toLowerCase() === c.key && e.metaKey === c.meta && e.ctrlKey === c.ctrl && e.altKey === c.alt && e.shiftKey === c.shift
