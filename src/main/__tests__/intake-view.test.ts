// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { anyLabel, INTAKE_NOTE, INTAKE_SETTING_NOTE, issueAge, needsListing, repoLine, waitingIssues, type RepoIssues } from '../../renderer/src/ide/intake-view'
import { ISSUE_LIMIT, SUGGESTED_LABEL } from '../intake'
import * as view from '../../renderer/src/ide/intake-view'

// SIGNOFF-62 step 4: what the Intake list says in the window, and that only a click starts an issue.
const repo = (f: Partial<RepoIssues>): RepoIssues => ({ repo: 'shop/shop_service', folder: '/work/shop_service', label: 'signoff', prefix: 'GH', state: 'listed', problem: null, issues: [], more: false, listedAt: '2026-12-29T09:00:00.000Z', ...f })
const issue = (number: number, started: boolean): RepoIssues['issues'][number] => ({ number, title: `Issue ${number}`, url: '', updatedAt: '2026-12-28T09:00:00Z', key: `GH-${number}`, started })
const ui = (f: string): string => readFileSync(join(__dirname, '../../renderer/src/ide', f), 'utf8')

describe('the Intake list in the window', () => {
  it('says why a repo shows no issues', () => {
    expect(repoLine(repo({ state: 'off', label: null, prefix: null }))).toEqual({ text: 'No issue label set, so nothing is listed. Settings → Tickets & branches → Work from issues.', problem: false })
    expect(repoLine(repo({ state: 'not listed' }))).toEqual({ text: 'Not listed yet.', problem: false })
    expect(repoLine(repo({}))).toEqual({ text: 'No open issue carries the label “signoff”.', problem: false })
    expect(repoLine(repo({ state: 'gh missing', problem: 'The gh command is not installed, or not on your PATH. Install the GitHub CLI, then Refresh.' }))).toEqual({ text: 'The gh command is not installed, or not on your PATH. Install the GitHub CLI, then Refresh.', problem: true })
    expect(repoLine(repo({ state: 'gh not logged in', problem: 'gh is not logged in. Run gh auth login in a terminal, then Refresh.' }))).toEqual({ text: 'gh is not logged in. Run gh auth login in a terminal, then Refresh.', problem: true })
    expect(repoLine(repo({ issues: [issue(1, false)] }))).toBeNull()
    expect(repoLine(repo({ issues: [issue(1, false)], more: true }))).toEqual({ text: 'The first 50 are listed; there may be more.', problem: false })
  })

  it('counts the issues not started yet; asks gh once for a repo never listed; shows nothing to refresh while all are off', () => {
    const repos = [repo({ issues: [issue(12, false), issue(7, true)] }), repo({ repo: 'shop/shop_web', state: 'off', label: null })]
    expect(waitingIssues(repos)).toBe(1)
    expect([needsListing(repos), anyLabel(repos)]).toEqual([false, true])
    expect(needsListing([repo({ state: 'not listed' })])).toBe(true)
    expect(anyLabel([repo({ state: 'off', label: null })])).toBe(false)
  })

  it('says, where you might expect it, that nothing is written to GitHub and nothing starts by itself', () => {
    expect(INTAKE_NOTE).toBe('Start opens a planning chat that first posts the requirement for you to sign. Nothing starts by itself. Signoff writes nothing to GitHub: no comment and no label change, so the issue looks the same there after you start it.')
    expect(INTAKE_SETTING_NOTE).toContain('Signoff keeps no token, and never comments on an issue or changes its labels')
    expect(view.INTAKE_OFF_NOTE).toBe('No issue label is set for this folder, so nothing is listed. Set one in Settings → Tickets & branches → Work from issues.')
  })

  it('an issue\'s age stays short: hours and days as elsewhere, then days, then months; nothing for a date it cannot read', () => {
    const now = Date.parse('2026-12-29T09:00:00Z')
    const h = (n: number): string => new Date(now - n * 3600_000).toISOString()
    expect([h(0), h(3), h(30), h(24 * 3), h(24 * 9), h(24 * 59), h(24 * 200)].map((t) => issueAge(t, now))).toEqual(['just now', '3 h ago', 'yesterday', '3 days ago', '9 days ago', '59 days ago', '7 months ago'])
    expect(issueAge('', now)).toBe('')
  })

  it('mirrors what main lists with', () => {
    expect([view.SUGGESTED_LABEL, view.ISSUE_LIMIT]).toEqual([SUGGESTED_LABEL, ISSUE_LIMIT])
  })

  it('an issue starts in one place: the Start button\'s click', () => {
    const source = ui('Intake.tsx')
    expect(source.match(/intake\.start\(/g)?.length).toBe(1)
    // The call sits in start(), and start() is called by the button's onClick and by nothing else: no effect, no timer.
    expect(source).toMatch(/const start = \(r: RepoIssues, i: IntakeIssue\): void => \{\n\s*setStarting\(i\.key\)\n\s*window\.api\.intake\.start\(/)
    expect(source.match(/\bstart\(r, i\)/g)).toEqual(['start(r, i)'])
    expect(source).toMatch(/onClick=\{\(\) => start\(r, i\)\}/)
    for (const f of ['Cost.tsx', 'Ticket.tsx', 'Settings.tsx', 'SessionPage.tsx', 'intake-view.ts']) expect(ui(f)).not.toMatch(/intake\.start\(/)
  })
})
