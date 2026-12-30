// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
document.getElementById('copy').addEventListener('click', async (e) => {
  await navigator.clipboard.writeText(document.getElementById('command').textContent)
  e.target.textContent = 'Copied'
  setTimeout(() => { e.target.textContent = 'Copy' }, 2000)
})
