// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Turns docs/guide/*.md and docs/privacy.md into the documentation pages: firebase/site/docs/<name>/index.html, and the
// words the search box looks through. Runs by itself before the site goes online (firebase.json, predeploy).
// Run: npm run build:site
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = process.argv[2] ?? join(ROOT, 'firebase/site/docs')
const GUIDE = join(ROOT, 'docs/guide')
const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
export const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const plain = (md) => md.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`#|>]|^-+\s*$|-{3,}/gm, ' ').replace(/\s+/g, ' ').trim()

const files = [...readdirSync(GUIDE).filter((f) => f.endsWith('.md')).map((f) => ({ name: f.replace(/^\d+-|\.md$/g, ''), order: f, path: join(GUIDE, f) })),
  { name: 'privacy', order: '14-privacy.md', path: join(ROOT, 'docs/privacy.md') }].sort((a, b) => (a.order < b.order ? -1 : 1))
const pages = files.map((f) => {
  const md = readFileSync(f.path, 'utf8')
  const title = /^# (.+)$/m.exec(md)?.[1]
  if (!title) throw new Error(`${f.path} has no title`)
  return { ...f, md, title, url: `/docs/${f.name}/` }
})

const text = (node) => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '')
const heading = (tag) => ({ children }) => h(tag, { id: slug(text(children)) }, children)
const components = {
  h2: heading('h2'), h3: heading('h3'),
  table: ({ children }) => h('div', { className: 'wide', tabIndex: 0 }, h('table', {}, children)),
  // A clip, or a picture with a dark one next to it.
  img: ({ src, alt }) => src.endsWith('.mp4') ? h('figure', {}, h('video', { src, poster: src.replace('.mp4', '.webp'), controls: true, muted: true, playsInline: true, preload: 'none', width: 1800, height: 1124, 'aria-label': alt }), h('figcaption', {}, alt)) : h('picture', {}, h('source', { srcSet: src.replace('-light.', '-dark.'), media: '(prefers-color-scheme: dark)' }), h('img', { src, alt, width: 1440, height: 900, loading: 'lazy' })),
  // A picture is a block of its own, never inside a paragraph.
  p: ({ children }) => (children?.type === components.img ? children : h('p', {}, children))
}
// The menu, in groups. A page in none of them stops the build, so none is ever left out.
const GROUPS = { 'Begin': ['start', 'why', 'first-ticket'], 'Every day': ['questions', 'changes', 'asking', 'shipping'], 'Go further': ['teams', 'visuals', 'files', 'sessions'], 'Good to know': ['features', 'settings', 'limits', 'privacy', 'problems'] }
const left = pages.filter((p) => !Object.values(GROUPS).flat().includes(p.name))
if (left.length) throw new Error(`in no group of the menu: ${left.map((p) => p.name).join(', ')}`)
pages.sort((a, b) => Object.values(GROUPS).flat().indexOf(a.name) - Object.values(GROUPS).flat().indexOf(b.name))
const item = (p, now) => `<li><a href="${p.url}"${p === now ? ' aria-current="page"' : ''}>${escape(p.title)}</a></li>`
const menu = (now) => Object.entries(GROUPS).map(([name, names]) => `<h2>${name}</h2><ul>${names.map((n) => item(pages.find((p) => p.name === n), now)).join('')}</ul>`).join('')
const page = (p, i) => {
  const [before, after] = [pages[i - 1], pages[i + 1]]
  const about = escape(plain(p.md.replace(/^# .+$/m, '').trim().split('\n\n')[0]).slice(0, 180))
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(p.title)} · Signoff AI documentation</title>
<meta name="description" content="${about}">
<link rel="icon" href="/logo.svg"><link rel="stylesheet" href="/site.css">
<script defer src="/docs.js"></script>
</head>
<body>
<a class="skip" href="#text">Skip to the text</a>
<header class="top"><nav aria-label="Main"><a class="brand" href="/"><img src="/logo.svg" alt="" width="36" height="36">Signoff AI</a>
<span class="links"><a href="/docs/">Documentation</a><a href="/install/">Install</a><a href="https://github.com/harshdigi/signoff-ai">GitHub</a></span></nav></header>
<div class="docs">
<nav class="menu" aria-label="Documentation">
<form role="search" hidden><label for="find">Search the documentation</label><input id="find" type="search" autocomplete="off"></form>
<ul class="found" aria-live="polite" hidden></ul>
<div class="pages">${menu(p)}</div>
</nav>
<main id="text"><article>
${renderToStaticMarkup(h(Markdown, { remarkPlugins: [remarkGfm], components }, p.md))}
<p class="next">${before ? `<a href="${before.url}">← ${escape(before.title)}</a>` : '<span></span>'}${after ? `<a href="${after.url}">${escape(after.title)} →</a>` : ''}</p>
</article></main>
</div>
</body>
</html>
`
}

const write = (name, content) => { const to = join(OUT, name); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, content) }
pages.forEach((p, i) => write(`${p.name}/index.html`, page(p, i)))
write('index.html', page(pages[0], 0).replace('<head>', `<head>\n<link rel="canonical" href="https://signoff-ai.web.app${pages[0].url}">`))
// One entry for each heading: where it is, and the words under it.
write('search.json', JSON.stringify(pages.flatMap((p) => p.md.split(/^(?=##? )/m).filter((part) => part.trim()).map((part) => {
  const title = /^##? (.+)$/m.exec(part)[1]
  return { page: p.title, title, url: part.startsWith('## ') ? `${p.url}#${slug(plain(title))}` : p.url, words: plain(part.replace(/^##? .+$/m, '')) }
}))))
console.log(`documentation: ${pages.length} pages`)
