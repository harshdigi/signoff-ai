// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Colours as data (SIGNOFF-61, looks): read a colour literal, write it back as hex, and compare two colours.
// - Only literals: hex, rgb(), hsl(), oklch(). No names, no var(), no functions that take other colours.
// - Pure: used by the main process (looks are checked there), the window (the look editor) and the CSS test.
export type Rgba = { r: number; g: number; b: number; a: number } // each 0..1, sRGB

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))
// A number, or a percentage of `whole`.
const num = (s: string, whole: number): number => (s.endsWith('%') ? (parseFloat(s) / 100) * whole : parseFloat(s))
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)%?$/
const MAX_LENGTH = 64

function fromHsl(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x]
  return [r + m, g + m, b + m]
}

const toLinear = (x: number): number => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const toGamma = (x: number): number => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)

// OKLab (Björn Ottosson, 2020) to linear sRGB and back.
function oklabToLinear(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
}
function oklab(c: Rgba): [number, number, number] {
  const [r, g, b] = [toLinear(c.r), toLinear(c.g), toLinear(c.b)]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}

// The parts inside name( ... ): three values and an optional alpha, written with spaces (and "/") or with commas.
function parts(body: string): string[] | null {
  const [main, alpha, ...rest] = body.split('/').map((x) => x.trim())
  if (rest.length) return null
  const list = main.includes(',') ? main.split(',').map((x) => x.trim()) : main.split(/\s+/)
  const all = alpha === undefined ? list : [...list, alpha]
  return (all.length === 3 || all.length === 4) && all.every((x) => NUMBER.test(x.replace(/deg$/, ''))) ? all : null
}

// A colour literal as sRGB, or null when the text is not one. A colour outside sRGB (oklch can name one) is clipped.
export function parseColour(text: string): Rgba | null {
  const t = text.trim().toLowerCase()
  if (!t || t.length > MAX_LENGTH) return null
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(t)?.[1]
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex
    const at = (i: number): number => parseInt(full.slice(i, i + 2), 16) / 255
    return { r: at(0), g: at(2), b: at(4), a: full.length === 8 ? at(6) : 1 }
  }
  const fn = /^(rgba?|hsla?|oklch)\(([^()]*)\)$/.exec(t)
  if (!fn) return null
  const p = parts(fn[2])
  if (!p) return null
  const a = p[3] === undefined ? 1 : clamp01(num(p[3], 1))
  if (fn[1].startsWith('rgb')) {
    if (p.slice(0, 3).some((x) => x.endsWith('deg'))) return null
    const [r, g, b] = p.slice(0, 3).map((x) => clamp01(num(x, 255) / 255))
    return { r, g, b, a }
  }
  if (fn[1].startsWith('hsl')) {
    if (p[1].endsWith('deg') || p[2].endsWith('deg') || !p[1].endsWith('%') || !p[2].endsWith('%')) return null
    const [r, g, b] = fromHsl(parseFloat(p[0]), clamp01(num(p[1], 1)), clamp01(num(p[2], 1)))
    return { r: clamp01(r), g: clamp01(g), b: clamp01(b), a }
  }
  // oklch(L C H): L 0..1 or a percentage; C a number (100% = 0.4); H in degrees.
  if (p[0].endsWith('deg') || p[1].endsWith('deg') || p[2].endsWith('%')) return null
  const L = clamp01(num(p[0], 1))
  const C = Math.max(0, num(p[1], 0.4))
  const H = (parseFloat(p[2]) * Math.PI) / 180
  const [r, g, b] = oklabToLinear(L, C * Math.cos(H), C * Math.sin(H)).map((x) => clamp01(toGamma(clamp01(x))))
  return { r, g, b, a }
}

const byte = (x: number): string => Math.round(clamp01(x) * 255).toString(16).padStart(2, '0')
// #rrggbb, or #rrggbbaa when the colour is see-through. Upper case, as the stylesheet writes its tokens.
export const toHex = (c: Rgba): string => `#${byte(c.r)}${byte(c.g)}${byte(c.b)}${c.a < 1 ? byte(c.a) : ''}`.toUpperCase()

// #rgb or #rrggbb as #rrggbb; null for anything else (a colour with alpha, a keyword, a function).
export const hex6 = (v: string | null): string | null =>
  !v ? null : /^#[0-9a-f]{6}$/i.test(v) ? v : /^#[0-9a-f]{3}$/i.test(v) ? '#' + [...v.slice(1)].map((c) => c + c).join('') : null

// WCAG 2.1 contrast ratio of two #rrggbb colours.
export function contrast(a: string, b: string): number {
  const lum = (h: string): number => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// `top` drawn over `bottom` at `alpha` (0..1), both #rrggbb: what a see-through colour ends up as. Mixed in sRGB,
// as the browser paints it.
export function over(top: string, alpha: number, bottom: string): string {
  const at = (h: string, i: number): number => parseInt(h.slice(i, i + 2), 16)
  return '#' + [1, 3, 5].map((i) => Math.round(at(top, i) * alpha + at(bottom, i) * (1 - alpha)).toString(16).padStart(2, '0')).join('').toUpperCase()
}

// How far apart two #rrggbb colours look: the distance in OKLab. About 0.02 is just noticeable; 0 is the same colour.
export function colourDistance(a: string, b: string): number {
  const [x, y] = [a, b].map((h) => oklab(parseColour(h)!))
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
}
