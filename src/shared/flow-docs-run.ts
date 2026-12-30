// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Writing flow docs in the background (main/flow-docs-run.ts), as the window shows it.
// - finding: Claude lists the project's flows. choose: you pick which to write. writing: one doc at a time.
export type FlowToWrite = { slug: string; name: string; covers: string }
export type FlowDocsRun = {
  folder: string; target: string
  phase: 'finding' | 'choose' | 'writing' | 'done' | 'stopped' | 'failed'
  flows: FlowToWrite[]          // found, not documented yet
  chosen: FlowToWrite[]; written: string[] // slugs
  notWritten: { name: string; why: string }[]
  brokenLinks: number           // in the docs written now
  problem: string | null        // why it failed
}
export const flowDocsBusy = (r: FlowDocsRun | null): boolean => !!r && ['finding', 'choose', 'writing'].includes(r.phase)
