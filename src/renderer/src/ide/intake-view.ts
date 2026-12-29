// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Issues labelled for Signoff, as the window sees them (SIGNOFF-62 step 4). Types mirror src/main/intake.ts (the
// renderer can't import main-process code). Main lists the issues and holds their text; nothing here starts one.
// Plain module (tests use it); the list itself is Intake.tsx.
import { ago } from '../board/types'

export type IntakeState = 'off' | 'not listed' | 'listed' | 'gh missing' | 'gh not logged in' | 'failed'
export type IntakeIssue = { number: number; title: string; url: string; updatedAt: string; key: string; started: boolean }
export type RepoIssues = { repo: string; folder: string; label: string | null; prefix: string | null; state: IntakeState; problem: string | null; issues: IntakeIssue[]; more: boolean; listedAt: string | null }

export const SUGGESTED_LABEL = 'signoff'
export const ISSUE_LIMIT = 50

// What the list says under Start, where you might expect the issue to change on GitHub.
export const INTAKE_NOTE = 'Start opens a planning chat that first posts the requirement for you to sign. Nothing starts by itself. Signoff writes nothing to GitHub: no comment and no label change, so the issue looks the same there after you start it.'
export const INTAKE_OFF_NOTE = 'No issue label is set for this folder, so nothing is listed. Set one in Settings → Tickets & branches → Work from issues.'
export const INTAKE_SETTING_NOTE = 'Open issues with this label are listed under Start ticket, each with a Start button. Empty: off. They are read with the gh command and its own login; Signoff keeps no token, and never comments on an issue or changes its labels.'

// A repo with a label that gh was never asked about: the list asks once when it opens.
export const needsListing = (repos: RepoIssues[]): boolean => repos.some((r) => r.state === 'not listed')
export const anyLabel = (repos: RepoIssues[]): boolean => repos.some((r) => r.state !== 'off')

// The line under a repo's name when it has no issue rows to show, or one more thing to say. null: nothing to add.
export function repoLine(r: RepoIssues): { text: string; problem: boolean } | null {
  if (r.state === 'off') return { text: 'No issue label set, so nothing is listed. Settings → Tickets & branches → Work from issues.', problem: false }
  if (r.state === 'not listed') return { text: 'Not listed yet.', problem: false }
  if (r.state !== 'listed') return { text: r.problem ?? 'gh could not list the issues.', problem: true }
  if (!r.issues.length) return { text: `No open issue carries the label “${r.label}”.`, problem: false }
  return r.more ? { text: `The first ${ISSUE_LIMIT} are listed; there may be more.`, problem: false } : null
}

// Issues not started yet, across the repos: what the list's heading counts.
export const waitingIssues = (repos: RepoIssues[]): number => repos.reduce((n, r) => n + r.issues.filter((i) => !i.started).length, 0)

// How long since an issue last changed, short enough for a row: ago() up to a week, then days, then months
// (ago() gives a full date from there, which pushes the title out of the row).
export function issueAge(updatedAt: string, now = Date.now()): string {
  const days = Math.floor((now - new Date(updatedAt).getTime()) / 86_400_000)
  if (isNaN(days)) return ''
  return days < 7 ? ago(updatedAt, now) : days < 60 ? `${days} days ago` : `${Math.round(days / 30)} months ago`
}
