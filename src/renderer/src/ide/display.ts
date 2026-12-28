// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// The display treatment (empty states, the walkthrough, the welcome page): a title with one part under a marigold
// highlighter swipe. Returns [before, marked, after].
// - mark: the words to put under the swipe; its last match in the title is used.
// - No mark, or one the title does not hold: the title's last word.
export function markSplit(title: string, mark?: string): [string, string, string] {
  const at = mark ? title.lastIndexOf(mark) : -1
  if (mark && at >= 0) return [title.slice(0, at), mark, title.slice(at + mark.length)]
  const m = /^(.*\s)?(\S+)$/.exec(title.trimEnd())
  return m ? [m[1] ?? '', m[2], ''] : ['', title, '']
}
