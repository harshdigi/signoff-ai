// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// signoff:// links, for Shortcuts and Siri (and any app that opens URLs).
// - signoff://run?skill=<name>  runs a skill.
// - signoff://ask?text=<words>  asks Claude.
// - decision-ide:// (the app's first name) still works, so Shortcuts made earlier keep running.
// Any web page can open a link like this, so links never run anything unattended by themselves:
// only a skill you pinned to the top bar runs right away; everything else lands in the chat input for you to send.
export const DEEP_LINK_SCHEMES = ['signoff', 'decision-ide'] as const
export type DeepLink = { action: 'run'; skill: string } | { action: 'ask'; text: string }

export function parseDeepLink(url: string): DeepLink | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (!DEEP_LINK_SCHEMES.some((scheme) => u.protocol === `${scheme}:`)) return null
  const what = u.hostname || u.pathname.replace(/^\/+/, '')
  if (what === 'run') {
    const skill = u.searchParams.get('skill') ?? ''
    return /^[\w:.-]{1,80}$/.test(skill) ? { action: 'run', skill } : null
  }
  if (what === 'ask') {
    const text = (u.searchParams.get('text') ?? '').trim()
    return text ? { action: 'ask', text: text.slice(0, 4000) } : null
  }
  return null
}
