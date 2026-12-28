// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// VS Code file icon themes (the JSON of an iconThemes contribution, such as Seti) for the app's own lists: the Files
// tree, tabs, Changes and search. Pure: fonts and pictures come back as URLs; AddonParts.tsx loads and draws them.
// - A file: its whole name, then its extensions longest first ("spec.ts", then "ts"), then its language, then the default.
// - A folder: its name, then the default folder icon.
// - In light mode the theme's "light" section answers first at each step.
// - Paths in the theme are read through assetUrl; one it refuses (null) drops that icon or font.
import { parseColour } from '../../../shared/colour'

export type IconView = { kind: 'img'; url: string } | { kind: 'glyph'; char: string; color?: string; font: string; size?: string }
type Assoc = {
  file?: string; folder?: string; folderExpanded?: string
  fileExtensions: Record<string, string>; fileNames: Record<string, string>; folderNames: Record<string, string>; languageIds: Record<string, string>
}
export type IconFont = { family: string; url: string; format: string; weight?: string; style?: string }
export type IconTheme = { fonts: IconFont[]; defs: Record<string, IconView>; dark: Assoc; light: Assoc | null }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const strings = (v: unknown): Record<string, string> =>
  isObject(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string').map(([k, x]) => [k.toLowerCase(), x as string])) : {}
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

function assoc(raw: Record<string, unknown>): Assoc {
  return {
    file: str(raw.file), folder: str(raw.folder), folderExpanded: str(raw.folderExpanded),
    fileExtensions: strings(raw.fileExtensions), fileNames: strings(raw.fileNames), folderNames: strings(raw.folderNames), languageIds: strings(raw.languageIds)
  }
}

// A theme is data from an add-on, and these two values end up in the style of a row's icon (AddonParts.tsx FileIcon).
// - colour: a colour literal only (hex, rgb(), hsl(), oklch()). No var(), so a theme cannot lean on, or stand in for,
//   one of the app's own tokens; anything else is dropped and the glyph takes the row's text colour.
// - size: a percentage from 50 to 200, or 8 to 24 px. Anything else is dropped (a glyph could otherwise be drawn
//   over the rows around it).
export const glyphColour = (v: unknown): string | undefined => (typeof v === 'string' && parseColour(v) ? v.trim() : undefined)
export function glyphSize(v: unknown): string | undefined {
  const m = typeof v === 'string' ? /^(\d{1,3}(?:\.\d+)?)(%|px)$/.exec(v.trim()) : null
  if (!m) return undefined
  const n = Number(m[1])
  return (m[2] === '%' ? n >= 50 && n <= 200 : n >= 8 && n <= 24) ? `${n}${m[2]}` : undefined
}

// "\\E001" (as the JSON has it) or "\uE001" to the character itself.
export function fontChar(raw: string): string {
  const m = /^\\([0-9a-fA-F]{1,6})$/.exec(raw)
  return m ? String.fromCodePoint(parseInt(m[1], 16)) : raw
}

// family: the CSS font family each theme font gets (unique per theme, so two themes' "seti" fonts do not clash).
export function parseIconTheme(raw: unknown, assetUrl: (path: string) => string | null, family: (fontId: string) => string): IconTheme {
  if (!isObject(raw)) throw new Error('an icon theme must be an object')
  if (!isObject(raw.iconDefinitions)) throw new Error('an icon theme needs iconDefinitions')
  const fonts: IconFont[] = []
  const fontIds: string[] = []
  for (const f of Array.isArray(raw.fonts) ? raw.fonts : []) {
    if (!isObject(f) || !str(f.id) || !Array.isArray(f.src)) continue
    const src = f.src.find((s): s is Record<string, unknown> => isObject(s) && !!str(s.path))
    const url = src && assetUrl(src.path as string)
    if (!url) continue
    fontIds.push(f.id as string)
    fonts.push({ family: family(f.id as string), url, format: str(src.format) ?? 'woff', weight: str(f.weight), style: str(f.style) })
  }
  const defaultFont = fontIds[0]
  const defs: Record<string, IconView> = {}
  for (const [id, d] of Object.entries(raw.iconDefinitions)) {
    if (!isObject(d)) continue
    if (str(d.iconPath)) {
      const url = assetUrl(d.iconPath as string)
      if (url) defs[id] = { kind: 'img', url }
      continue
    }
    const fontId = str(d.fontId) ?? defaultFont
    if (str(d.fontCharacter) && fontId && fontIds.includes(fontId)) {
      const [color, size] = [glyphColour(d.fontColor), glyphSize(d.fontSize)]
      defs[id] = { kind: 'glyph', char: fontChar(d.fontCharacter as string), font: family(fontId), ...(color ? { color } : {}), ...(size ? { size } : {}) }
    }
  }
  return { fonts, defs, dark: assoc(raw), light: isObject(raw.light) ? assoc(raw.light) : null }
}

// The icon for a path, or null when the theme has none for it (the list then shows its own).
export function iconFor(theme: IconTheme, path: string, isFolder: boolean, opts: { dark: boolean; languageOf: (path: string) => string }): IconView | null {
  const order = !opts.dark && theme.light ? [theme.light, theme.dark] : [theme.dark]
  const pick = (get: (a: Assoc) => string | undefined): IconView | null => {
    for (const a of order) {
      const id = get(a)
      if (id && theme.defs[id]) return theme.defs[id]
    }
    return null
  }
  const name = (path.split('/').pop() ?? path).toLowerCase()
  if (isFolder) return pick((a) => a.folderNames[name]) ?? pick((a) => a.folder)
  const exts = name.split('.').slice(1).map((_, i, parts) => parts.slice(i).join('.')) // "a.spec.ts": spec.ts, ts
  return pick((a) => a.fileNames[name])
    ?? exts.map((e) => pick((a) => a.fileExtensions[e])).find(Boolean)
    ?? pick((a) => a.languageIds[opts.languageOf(path)])
    ?? pick((a) => a.file)
}

// For an add-on's own theme: a theme path resolved against assetBaseUrl, kept only inside the add-on's own folder.
export function addonAssetUrl(addonId: string, assetBaseUrl: string): (path: string) => string | null {
  const own = `signoff-addon://${addonId}/`
  if (!assetBaseUrl.startsWith(own)) throw new Error(`assetBaseUrl must be inside ${own}`)
  const base = assetBaseUrl.endsWith('/') ? assetBaseUrl : `${assetBaseUrl}/`
  return (path) => {
    try {
      const url = new URL(path, base).href
      return url.startsWith(own) ? url : null
    } catch {
      return null
    }
  }
}
