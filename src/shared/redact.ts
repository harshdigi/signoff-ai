// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Obvious secrets in text that is about to be shown (a tool's output in the chat). Pure: text in, segments out.
// - Only for display. Stored conversations, their copies and the search index keep the text as it is.
// - A secret segment carries the original value, so one click can show that one value.
// - Shapes only: a token with a known prefix, a key block, a password inside an address. A value with no known
//   shape is not found.
export type SecretKind = 'private key' | 'password' | 'token' | 'key'
export type Segment = { text: string; secret?: SecretKind }
export const MASK = '••••••••'

// The two shapes the "Secrets" review rule (sensitive.ts) matches in exactly this form.
export const GITHUB_TOKEN = '\\bghp_[A-Za-z0-9]{20,}'
export const AWS_KEY_ID = '\\bAKIA[0-9A-Z]{16}\\b'

// The secret is group 1 when the pattern has one, else the whole match.
const SHAPES: { kind: SecretKind; re: string; flags?: string }[] = [
  // A key block; one cut short (no END line) runs to the end of the text.
  { kind: 'private key', re: '-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)' },
  // scheme://user:password@host (postgres, mysql, mongodb, redis, https…): the password only.
  { kind: 'password', re: '\\b[a-z][a-z0-9+.-]*://[^\\s:/@]*:([^\\s@/]+)@', flags: 'i' },
  // A JWT: three base64url parts, the first two starting with {" .
  { kind: 'token', re: '\\beyJ[A-Za-z0-9_-]{8,}\\.eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]+' },
  { kind: 'token', re: '\\bBearer\\s+([A-Za-z0-9._~+/-]{16,}=*)' },
  { kind: 'key', re: AWS_KEY_ID },
  { kind: 'token', re: GITHUB_TOKEN },
  { kind: 'token', re: '\\b(?:gh[ousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})' },
  { kind: 'token', re: '\\bxox[abprs]-[A-Za-z0-9-]{10,}' },
  // sk-…, sk-ant-…, sk-proj-…; sk_live_… and rk_live_…; AIza… .
  { kind: 'key', re: '\\bsk-[A-Za-z0-9_-]{20,}' },
  { kind: 'key', re: '\\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}' },
  { kind: 'key', re: '\\bAIza[0-9A-Za-z_-]{35}\\b' },
  // api_key = "…", "password": "…", token: '…': a quoted value of 8 or more characters with no space.
  { kind: 'password', re: '(?:api[_-]?key|secret|password|passwd|token)["\']?\\s*[:=]\\s*["\']([^"\'\\s]{8,})["\']', flags: 'i' }
]

type Span = { start: number; end: number; kind: SecretKind }

function spans(text: string): Span[] {
  const found: Span[] = []
  for (const s of SHAPES) {
    for (const m of text.matchAll(new RegExp(s.re, 'g' + (s.flags ?? '')))) {
      const value = m[1] ?? m[0]
      const start = m.index + m[0].indexOf(value)
      found.push({ start, end: start + value.length, kind: s.kind })
    }
  }
  // Earliest first, the longer one on a tie; a span inside or across one already taken is dropped.
  found.sort((a, b) => a.start - b.start || b.end - a.end)
  const kept: Span[] = []
  for (const f of found) if (f.end > f.start && f.start >= (kept.at(-1)?.end ?? 0)) kept.push(f)
  return kept
}

export function redact(text: string): Segment[] {
  const out: Segment[] = []
  let at = 0
  for (const s of spans(text)) {
    if (s.start > at) out.push({ text: text.slice(at, s.start) })
    out.push({ text: text.slice(s.start, s.end), secret: s.kind })
    at = s.end
  }
  if (at < text.length) out.push({ text: text.slice(at) })
  return out
}

// The text as shown before any click: every secret replaced by the mask.
export const masked = (text: string): string => redact(text).map((s) => (s.secret ? MASK : s.text)).join('')
