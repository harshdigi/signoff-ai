// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// The chat's working strip: what runs now and for how long (ChatPanel WorkingStrip draws it).

// "0:42", "12:05", "1:02:03". A start in the future (clocks differ) shows 0:00.
export function elapsed(sinceMs: number, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - sinceMs) / 1000))
  const p = (n: number): string => String(n).padStart(2, '0')
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
  return h ? `${h}:${p(m)}:${p(sec)}` : `${m}:${p(sec)}`
}

// What the strip says is running, first one that is known:
// - the session's live status line from its hooks ("Bash: bundle exec rspec");
// - the turn's newest tool step, as the steps row words it;
// - nothing: the strip then says only "Working".
export const runningNow = (activity: { status: string; detail: string | null } | null | undefined, lastStep: string | null): string | null =>
  (activity?.status === 'working' ? activity.detail : null) || lastStep || null

// When the work began: the hooks' own start while they report working; else null (the strip counts from when it appeared).
export const workingSince = (activity: { status: string; since: string } | null | undefined): number | null => {
  if (activity?.status !== 'working') return null
  const t = new Date(activity.since).getTime()
  return isNaN(t) ? null : t
}
