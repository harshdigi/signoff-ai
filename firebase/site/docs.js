// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// The search box of the documentation. It looks through a list that comes with the site; what you type goes nowhere.
const form = document.querySelector('.menu form'), box = form.querySelector('input'), found = document.querySelector('.found'), pages = document.querySelector('.pages')
let list = null
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }

// Every word has to be there; a word in the title counts most.
function matches(typed) {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
  return list.map((s) => {
    const title = `${s.title} ${s.page}`.toLowerCase(), all = `${title} ${s.words}`.toLowerCase()
    return { s, score: words.every((w) => all.includes(w)) ? 1 + words.filter((w) => title.includes(w)).length * 3 : 0 }
  }).filter((m) => m.score).sort((a, b) => b.score - a.score).slice(0, 8).map((m) => m.s)
}
async function search() {
  const typed = box.value.trim()
  found.hidden = !typed; pages.hidden = !!typed
  if (!typed) return
  try { list ??= await (await fetch('/docs/search.json')).json() } catch { found.replaceChildren(el('li', {}, 'Search could not load. Check your connection and type again.')); return }
  if (box.value.trim() !== typed) return
  const hits = matches(typed)
  found.replaceChildren(...(hits.length ? hits.map((s) => el('li', {}, el('a', { href: s.url }, s.title, el('small', {}, s.page === s.title ? s.words.slice(0, 70) + '…' : s.page)))) : [el('li', {}, `Nothing about "${typed}". Try another word.`)]))
}
form.hidden = false // without JavaScript there is no search, so no box
box.addEventListener('input', () => void search())
form.addEventListener('submit', (e) => { e.preventDefault(); found.querySelector('a')?.click() })
