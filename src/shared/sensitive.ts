// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { AWS_KEY_ID, GITHUB_TOKEN } from './redact'

// Sensitive changes (SIGNOFF-44-REVIEW): a proposal that touches one of these areas is never accepted by Claude on
// its own (D2). (The checks list it once came with was removed at the user's request.)
// - Rules are per folder, edited in Settings; the suggested set below is the starting point (D1).
// - A rule matches a changed file by path glob, or an added line by a word pattern (a regular expression).
// - Claude may add reasons with --sensitive; it can never remove an area a rule matched.

// The six areas the app ships, then ids from before the neutral set (SIGNOFF-60): rules saved earlier still carry them.
export const AREAS = ['auth', 'money', 'personal', 'migration', 'api', 'secrets', 'kyc', 'card', 'merchant'] as const
export type Area = (typeof AREAS)[number]
export type Rule = { area: Area; paths: string[]; words: string[] }
export type Rules = { default: Rule[]; folders: Record<string, Rule[]> }
export type Hit = { area: Area | 'claude'; why: string[] }
export type Check = { text: string; kind: 'area' | 'assumption'; state: 'open' | 'ticked' | 'answered'; reply: string | null }

export const AREA_NAMES: Record<Area, string> = {
  auth: 'Sign-in and access', money: 'Payments and money', personal: 'Personal data',
  migration: 'Database changes', api: 'Public API', secrets: 'Secrets',
  kyc: 'Identity checks (older rule)', card: 'Card data (older rule)', merchant: 'Public API (older rule)'
}

// A name anywhere in the path: a file (refunds.rb) or a folder (refunds/create.rb).
const named = (...words: string[]): string[] => words.flatMap((w) => [`**/*${w}*`, `**/*${w}*/**`])

// The suggested set: generic areas any project can have, nothing from one line of business.
// Word patterns use word boundaries, so "refund" does not match "refunded_at_label".
export const SUGGESTED: Rule[] = [
  { area: 'auth', paths: ['**/auth/**', ...named('authenticat', 'authoriz', 'permission', 'rbac', 'login', 'password')],
    words: ['\\bauthenticate\\b', '\\bauthorize\\b', '\\bjwt\\b', '\\bbcrypt\\b', 'skip_before_action'] },
  { area: 'money', paths: named('payment', 'billing', 'invoice', 'refund'),
    words: ['\\brefund\\b', '\\bledger\\b', '\\bexchange_rate\\b', '\\bamount_cents\\b', '\\bcvv\\b', '\\bcard_number\\b'] },
  { area: 'personal', paths: ['**/pii/**', '**/gdpr/**', ...named('personal_data', 'passport', 'identity_doc')],
    words: ['\\bssn\\b', '\\bdate_of_birth\\b', '\\bpassport_number\\b', '\\bnational_id\\b'] },
  { area: 'migration', paths: ['db/migrate/**', '**/migrations/**', '**/migrate-*.sql', '**/schema.sql', 'db/schema.rb', 'db/structure.sql'], words: [] },
  { area: 'api', paths: ['**/controllers/api/**', '**/api/v[0-9]*/**', ...named('webhook'), '**/sdk*/**', '**/serializers/api/**', '**/openapi*'], words: [] },
  { area: 'secrets', paths: ['**/.env*', '**/credentials*', ...named('secret'), '**/*.pem', '**/*.key'],
    words: ['(api[_-]?key|secret|password|token)\\s*[:=]\\s*[\'"][^\'"]{8,}', GITHUB_TOKEN, '\\bxox[bp]-', AWS_KEY_ID,'postgres(ql)?://[^\\s:]+:[^\\s@]+@'] }
]

// Glob to RegExp: ** any depth, * within one path part, ? one character. Matched against the repo-relative path,
// and also against its base name so "**/x*" style globs work at the top level.
export function globRe(glob: string): RegExp {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]
    if (ch === '*' && glob[i + 1] === '*') {
      re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*'
      i += glob[i + 2] === '/' ? 2 : 1
    } else if (ch === '*') re += '[^/]*'
    else if (ch === '?') re += '[^/]'
    else if (ch === '[' || ch === ']') re += ch // character classes pass through, e.g. v[0-9]
    else re += ch.replace(/[.+^${}()|\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`, 'i')
}

// The rules for a folder: the longest configured folder that contains it, else the default.
export function rulesFor(rules: Rules, cwd: string): Rule[] {
  const own = Object.keys(rules.folders).filter((f) => cwd === f || cwd.startsWith(f.endsWith('/') ? f : f + '/')).sort((a, b) => b.length - a.length)[0]
  return own ? rules.folders[own] : rules.default
}

// Which areas a patch touches, and why. files: the changed paths; added: the patch's added lines (without "+").
export function match(rules: Rule[], files: string[], added: string[]): Hit[] {
  const hits: Hit[] = []
  for (const r of rules) {
    const why: string[] = []
    const globs = r.paths.map(globRe)
    for (const f of files) if (globs.some((g) => g.test(f))) why.push(f)
    const words = r.words.map((w) => new RegExp(w, 'i'))
    for (const l of added) {
      const w = words.find((x) => x.test(l))
      if (w) why.push(`"${l.trim().slice(0, 80)}"`)
    }
    if (why.length) hits.push({ area: r.area, why: [...new Set(why)].slice(0, 5) })
  }
  return hits
}

// A word pattern that is not a valid regular expression is refused when rules are saved.
export function badPattern(rules: Rules): string | null {
  for (const list of [rules.default, ...Object.values(rules.folders)]) {
    for (const r of list) {
      if (!AREAS.includes(r.area)) return `unknown area ${r.area}`
      for (const w of r.words) {
        try {
          new RegExp(w)
        } catch {
          return `not a valid pattern: ${w}`
        }
      }
    }
  }
  return null
}

// Summary points must say whether they were checked (D4): "- [verified <evidence>] ..." or "- [inferred] ...".
// Returns the bullet lines that carry neither label.
const BULLET = /^\s*[-*]\s+/
const LABEL = /^\s*[-*]\s+\[(?:verified\s+(\S[^\]]*)|inferred)\]\s*(\S.*)$/
export const unlabelled = (summary: string): string[] => summary.split('\n').filter((l) => BULLET.test(l) && !LABEL.test(l)).map((l) => l.trim())
// The labelled points, in order. verified: what it was checked against; null: inferred.
export type LabelledPoint = { verified: string | null; text: string }
export const labelledPoints = (summary: string): LabelledPoint[] =>
  summary.split('\n').flatMap((l) => { const m = LABEL.exec(l); return m ? [{ verified: m[1]?.trim() ?? null, text: m[2].trim() }] : [] })

// The added lines of a unified diff, without their "+".
export const addedLines = (patch: string): string[] => patch.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1))
