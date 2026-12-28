// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// The releases page of a public GitHub repository, for "Check for updates" (main/update-check.ts).
// - The app fetches and installs nothing: the page opens in your browser.
// - repo must be written exactly as https://github.com/<owner>/<repo>: https, that host, and only those two path
//   parts. No port, sign-in, query, fragment, trailing slash or ".git".
// - Anything else: null, and nothing opens.
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/
const REPO = /^[A-Za-z0-9._-]{1,100}$/

export function releasesPage(repo: string): string | null {
  let u: URL
  try {
    u = new URL(repo)
  } catch {
    return null
  }
  const [, owner, name, ...more] = u.pathname.split('/')
  if (u.protocol !== 'https:' || u.hostname !== 'github.com' || more.length) return null
  if (!OWNER.test(owner ?? '') || !REPO.test(name ?? '') || /^\.+$|\.git$/.test(name)) return null
  const exact = `https://github.com/${owner}/${name}`
  return repo === exact ? `${exact}/releases` : null
}
