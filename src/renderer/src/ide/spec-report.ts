// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { TestCase } from '../board/types'
import { resultFor, type SpecExample, type SpecFile, type SpecRun } from '../../../shared/spec-runs'

// The spec report (Test plan → Specs): what the changed specs are, how their latest runs went, the test plan cases,
// and Claude's review of the specs. Plain Markdown, so it can be pasted into a PR or a ticket. Built only from data
// the app has; anything not run yet is said to be not run.
// The run types and the run reader are shared with the result report (src/shared/spec-runs.ts).
export type { SpecExample, SpecFile, SpecRun }

export function specReport(o: { title: string; at: Date; specs: SpecFile[]; runs: SpecRun[]; cases: TestCase[]; review: string | null }): string {
  const rows = o.specs.map((s) => ({ s, r: resultFor(o.runs, s.root, s.file) }))
  const all = rows.flatMap((x) => x.r?.examples ?? [])
  const count = (st: SpecExample['status']): number => all.filter((e) => e.status === st).length
  const notRun = rows.filter((x) => !x.r)
  const out: string[] = [
    `# Spec report: ${o.title}`,
    `_${o.at.toLocaleString()}_`,
    '',
    '## Summary',
    `- Spec files changed: ${o.specs.length} (${o.specs.length - notRun.length} run, ${notRun.length} not run)`,
    `- Examples: ${all.length} run, ${count('passed')} passed, ${count('failed')} failed, ${count('pending')} pending`,
    `- Test plan: ${o.cases.filter((c) => c.status === 'pass').length} of ${o.cases.length} cases passing`,
    '',
    '## Spec files'
  ]
  for (const { s, r } of rows) {
    const label = `\`${s.repo}/${s.file}\``
    if (!r) { out.push(`- ${label}: not run`); continue }
    if (r.run.status === 'error') { out.push(`- ${label}: could not run (${(r.run.error ?? '').split('\n').pop()})`); continue }
    const failed = r.examples.filter((e) => e.status === 'failed')
    out.push(`- ${label}: ${failed.length ? `✗ ${failed.length} failing` : '✓ passing'} (${r.examples.length} examples, ${s.framework ?? r.run.framework})`)
    for (const e of failed) out.push(`  - ${e.name}${e.line ? ` (line ${e.line})` : ''}: ${(e.message ?? '').split('\n')[0].slice(0, 300)}`)
  }
  out.push('', '## Test plan')
  if (!o.cases.length) out.push('- No test cases yet.')
  for (const c of o.cases) {
    out.push(`- #${c.idx} ${c.title}: **${c.status}**${c.verified_by ? ` (verified by ${c.verified_by === 'claude' ? 'Claude' : 'you'})` : ''}`)
    if (c.evidence) out.push(`  - Evidence: ${c.evidence.split('\n').join(' ').slice(0, 400)}`)
  }
  out.push('', '## Review of the specs (Claude)', o.review ?? '_Not reviewed yet: use "Review specs with Claude"._')
  return out.join('\n') + '\n'
}
