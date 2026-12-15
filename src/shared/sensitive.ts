// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Sensitive changes (SIGNOFF-44-REVIEW): a proposal that touches one of these areas is never accepted by Claude on
// its own (D2). (The checks list it once came with was removed at the user's request.)
// - Rules are per folder, edited in Settings; the suggested set below is the starting point (D1).
// - A rule matches a changed file by path glob, or an added line by a word pattern (a regular expression).
// - Claude may add reasons with --sensitive; it can never remove an area a rule matched.

export const AREAS = ['auth', 'money', 'kyc', 'card', 'migration', 'merchant', 'secrets'] as const
export type Area = (typeof AREAS)[number]
export type Rule = { area: Area; paths: string[]; words: string[] }
export type Rules = { default: Rule[]; folders: Record<string, Rule[]> }
export type Hit = { area: Area | 'claude'; why: string[] }
export type Check = { text: string; kind: 'area' | 'assumption'; state: 'open' | 'ticked' | 'answered'; reply: string | null }

export const AREA_NAMES: Record<Area, string> = {
  auth: 'Auth and access', money: 'Money movement', kyc: 'KYC data', card: 'Card data',
  migration: 'Database migration', merchant: 'Merchant-facing contract', secrets: 'Secrets'
}

// A name anywhere in the path: a file (payouts.rb) or a folder (payouts/create.rb).
const named = (...words: string[]): string[] => words.flatMap((w) => [`**/*${w}*`, `**/*${w}*/**`])

// The suggested set. Word patterns use word boundaries so "card" in "dashboard card" or "Cards.tsx" does not match.
export const SUGGESTED: Rule[] = [
  { area: 'auth', paths: ['**/auth/**', ...named('authenticat', 'authoriz', 'permission', 'rbac', 'login', 'password')],
    words: ['\\bauthenticate\\b', '\\bauthorize\\b', '\\bjwt\\b', '\\bbcrypt\\b', 'skip_before_action'] },
  { area: 'money', paths: named('payout', 'refund', 'ledger', 'settlement', 'remittance', 'payin'),
    words: ['\\bfx_rate\\b', '\\bexchange_rate\\b', '\\bledger\\b', '\\bdebit\\b', '\\bcredit_amount\\b'] },
  { area: 'kyc', paths: named('kyc', 'aadhaar', 'passport', 'rfi'),
    words: ['\\baadhaar\\b', '\\bpan_number\\b', '\\bpassport_number\\b', '\\bkyc_document'] },
  { area: 'card', paths: [...named('card_issu'), '**/cards/**'],
    words: ['\\bcvv\\b', '\\bcard_number\\b', '\\bpan\\b'] },
  { area: 'migration', paths: ['db/migrate/**', '**/migrations/**', '**/migrate-*.sql', '**/schema.sql', 'db/schema.rb', 'db/structure.sql'], words: [] },
  { area: 'merchant', paths: ['**/controllers/api/**', '**/api/v[0-9]*/**', ...named('webhook'), '**/sdk*/**', '**/checkout/**', '**/serializers/api/**', '**/openapi*'], words: [] },
  { area: 'secrets', paths: ['**/.env*', '**/credentials*', ...named('secret'), '**/*.pem', '**/*.key'],
    words: ['(api[_-]?key|secret|password|token)\\s*[:=]\\s*[\'"][^\'"]{8,}', '\\bghp_[A-Za-z0-9]{20,}', '\\bxox[bp]-', '\\bAKIA[0-9A-Z]{16}\\b', 'postgres(ql)?://[^\\s:]+:[^\\s@]+@'] }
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
const LABEL = /^\s*[-*]\s+\[(verified\s+\S[^\]]*|inferred)\]\s*\S/
export const unlabelled = (summary: string): string[] => summary.split('\n').filter((l) => BULLET.test(l) && !LABEL.test(l)).map((l) => l.trim())

// The added lines of a unified diff, without their "+".
export const addedLines = (patch: string): string[] => patch.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1))
