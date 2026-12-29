// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Spec runs as reports read them (the spec report, the result report). Mirrors TestRun in src/main/testing.ts: the app
// runs the specs and keeps their runs; nothing here runs anything.
export type SpecExample = { name: string; status: 'passed' | 'failed' | 'pending'; file: string; line: number | null; message: string | null }
export type SpecRun = { id: string; root: string; target: string; status: 'running' | 'passed' | 'failed' | 'error'; examples: SpecExample[]; summary: string; error: string | null; started_at: number; framework: string }
export type SpecFile = { repo: string; root: string; file: string; framework: string | null }

// The newest finished run that included this file, and its examples for this file.
export function resultFor(runs: SpecRun[], root: string, file: string): { run: SpecRun; examples: SpecExample[] } | null {
  const run = runs.filter((r) => r.status !== 'running' && r.target.split(' ').includes(file) && r.root === root).sort((a, b) => b.started_at - a.started_at)[0]
  if (!run) return null
  const own = run.examples.filter((e) => e.file === file || e.file.endsWith('/' + file))
  return { run, examples: own.length ? own : run.target === file ? run.examples : [] }
}

// A path that holds tests, in any of the frameworks the app runs (the review list, the changed spec files).
const TEST = /(^|\/)(spec|specs|test|tests|__tests__)\/|_spec\.rb$|_test\.(rb|py|go)$|(^|\/)test_[^/]+\.py$|\.(test|spec)\.[jt]sx?$/
export const isTest = (path: string): boolean => TEST.test(path)
