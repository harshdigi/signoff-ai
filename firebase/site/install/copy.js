// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Copy buttons, and one switch that shows only the steps for your system. Without JavaScript every system's steps show.
for (const b of document.querySelectorAll('[data-copy]')) b.addEventListener('click', async () => {
  await navigator.clipboard.writeText(b.previousElementSibling.textContent)
  b.textContent = 'Copied'
  setTimeout(() => { b.textContent = 'Copy' }, 2000)
})

const systems = document.getElementById('systems'), buttons = [...systems.querySelectorAll('button')]
// Which system a link points into, so /install/#windows opens on Windows whatever you are on.
const linked = () => { const place = location.hash && document.getElementById(location.hash.slice(1)); return place && place.closest('[data-os]')?.dataset.os }
const own = () => (/Windows/.test(navigator.userAgent) ? 'windows' : /Linux|X11/.test(navigator.userAgent) ? 'linux' : 'mac')
function show(system) {
  for (const e of document.querySelectorAll('[data-os]')) e.hidden = !e.dataset.os.split(' ').includes(system)
  for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.for === system))
}
for (const b of buttons) b.addEventListener('click', () => show(b.dataset.for))
const follow = () => { const system = linked(); if (system) { show(system); document.getElementById(location.hash.slice(1)).scrollIntoView() } }
systems.hidden = false
show(own())
follow()
addEventListener('hashchange', follow)
