// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeAll, describe, expect, it } from 'vitest'
import { PLAIN } from '../../shared/plain-words'
import { ROWS, SECTIONS } from '../../renderer/src/ide/settings-sections'
import { BUILT_IN } from '../workflows'

const ROOT = join(__dirname, '../../..'), SITE = join(ROOT, 'firebase/site'), GUIDE = join(ROOT, 'docs/guide')
const read = (p: string): string => readFileSync(p, 'utf8')
let docs: string, pages: Record<string, string>
beforeAll(() => {
  docs = mkdtempSync(join(tmpdir(), 'site-'))
  execFileSync('node', [join(ROOT, 'scripts/build-site.mjs'), docs])
  pages = Object.fromEntries([['/', read(join(SITE, 'index.html'))], ['/install/', read(join(SITE, 'install/index.html'))],
    ...readdirSync(docs, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => [`/docs/${d.name}/`, read(join(docs, d.name, 'index.html'))])])
})
const onDisk = (path: string): string => (path.startsWith('/docs/') ? join(docs, path.slice(6)) : join(SITE, path))

describe('the site', () => {
  it('every link, picture, style and script on it exists, and every place on a page a link names', () => {
    const missing: string[] = []
    for (const [at, html] of Object.entries(pages)) for (const [, value] of html.matchAll(/(?:href|src|srcset|srcSet|poster)="([^"]+)"/g)) {
      if (/^(https:|mailto:)/.test(value)) continue
      const [path, id] = value.split('#')
      const target = path ? path : at
      if (!existsSync(join(onDisk(target), target.endsWith('/') ? 'index.html' : ''))) missing.push(`${at}: ${value}`)
      else if (id && !(pages[target === '/docs/' ? '/docs/start/' : target] ?? '').includes(`id="${id}"`)) missing.push(`${at}: ${value}`)
    }
    expect(missing).toEqual([])
  })
  // The free plan switches the whole site off, sign-in included, when a month's traffic is used up.
  it('stays light: a clip loads only on play, and every clip and picture is small and used', () => {
    const all = Object.values(pages).join('') + read(join(SITE, 'home.js'))
    for (const [, name] of all.matchAll(/data-clip="(\w+)"/g)) expect([name, existsSync(join(SITE, `clips/${name}.mp4`))]).toEqual([name, true])
    for (const [tag] of all.matchAll(/<video[^>]*>/g)) expect(tag).toMatch(/preload="none"/)
    for (const dir of ['clips', 'pics']) for (const f of readdirSync(join(SITE, dir))) {
      expect([f, statSync(join(SITE, dir, f)).size < (f.endsWith('.mp4') ? 1_300_000 : 130_000)]).toEqual([f, true])
      expect([f, all.includes(`/${dir}/${f}`)]).toEqual([f, true])
    }
  })
  it('search leads to places that exist', () => {
    const list = JSON.parse(read(join(docs, 'search.json'))) as { url: string; title: string }[]
    expect(list.length).toBeGreaterThan(30)
    expect(list.filter((s) => { const [path, id] = s.url.split('#'); return !pages[path] || (!!id && !pages[path].includes(`id="${id}"`)) })).toEqual([])
  })
  it('names settings, team setups and choices as the app does', () => {
    const guide = readdirSync(GUIDE).map((f) => read(join(GUIDE, f))).join('\n')
    const sections = Object.fromEntries(SECTIONS.map((s) => [s.title, s.id as string]))
    const wrong = [...guide.matchAll(/\*\*(?:Settings → )?([^*→]+?)(?: → ([^*→]+?))?\*\*/g)].map((m) => [m[1], m[2]] as const).filter(([a, b]) => b && a in sections)
      .filter(([a, b]) => !ROWS.some((r) => (r.section as string) === sections[a] && r.title === b))
    expect(wrong).toEqual([])
    for (const w of BUILT_IN) expect(guide).toContain(`**${w.name}**`)
    for (const k of ['ask', 'planFirst', 'factory', 'full'] as const) expect(guide).toContain(`**${PLAIN.asks[k]}**`)
    expect(guide).toContain(`**${PLAIN.justTalk}**`)
  })
  it('sends the app\'s sign-in visit on, code and all; anyone else stays', () => {
    const go = (hash: string): string | null => {
      let to: string | null = null
      new Function('location', read(join(SITE, 'to-sign-in.js')))({ hash, replace: (u: string) => { to = u } })
      return to
    }
    const code = 'a1_-'.repeat(8)
    expect([go(`#port=5000&code=${code}`), go(''), go('#features'), go('#port=5000')]).toEqual([`/sign-in/#port=5000&code=${code}`, null, null, null])
    expect(pages['/'].indexOf('/to-sign-in.js')).toBeLessThan(pages['/'].indexOf('<title>'))
  })
  it('loads nothing from anyone else, so nobody can follow visitors', () => {
    for (const [at, html] of Object.entries(pages)) expect([at, [...html.matchAll(/<(?:script|link|img|source|video|iframe)[^>]+(?:src|href|srcset)="https?:[^"]+"/gi)].map((m) => m[0]).filter((t) => !t.includes('canonical'))]).toEqual([at, []])
  })
})
