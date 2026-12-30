// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { delimiter, homedir, join } from '../shared/path'
import { programName } from '../shared/system-paths'
import { execFile } from 'child_process'
import { existsSync } from 'fs'
import { shellPathKnown } from './shell-env'

// One-shot headless Claude runs (claude -p): Siri's `signoff ask`, the monitor's setup check and error checks.
// - Nobody is there to approve anything: permission prompts are off, so only actions that need no approval run.
// - Hooks are off for the run (disableAllHooks): a Stop hook that blocks would make Claude answer the hook instead.

// A program from PATH; Shortcuts runs scripts with a short PATH, so also try where installers put programs.
export function findOnPath(name: string, path = process.env.PATH ?? '', home = homedir()): string | null {
  for (const d of [...path.split(delimiter), join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'])
    if (d && existsSync(join(d, programName(name)))) return join(d, programName(name))
  return null
}
export const findClaude = (path = process.env.PATH ?? '', home = homedir()): string | null => findOnPath('claude', path, home)

// output json: one JSON object with the reply in result, plus usage and cost (map-claude.ts reads them).
export function headlessArgs(prompt: string, o: { system?: string; addDirs?: string[]; allow?: string[]; disallow?: string[]; model?: string; output?: 'text' | 'json'; maxBudgetUsd?: number } = {}): string[] {
  return ['-p', prompt, '--output-format', o.output ?? 'text', '--permission-prompts', 'none', '--settings', JSON.stringify({ disableAllHooks: true }),
    ...(o.system ? ['--append-system-prompt', o.system] : []), ...(o.addDirs ?? []).flatMap((d) => ['--add-dir', d]),
    ...(o.allow?.length ? ['--allowedTools', o.allow.join(',')] : []), ...(o.disallow?.length ? ['--disallowedTools', o.disallow.join(',')] : []), ...(o.model ? ['--model', o.model] : []),
    ...(o.maxBudgetUsd !== undefined ? ['--max-budget-usd', String(o.maxBudgetUsd)] : [])]
}

// Runs without blocking the caller (the app's main process must stay responsive while Claude works).
// signal: aborting it ends Claude; the run then resolves with code 1.
export async function runHeadless(args: string[], o: { cwd: string; env?: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal }): Promise<{ code: number; out: string }> {
  await shellPathKnown() // `claude` is found on the login shell's PATH
  const claude = findClaude()
  if (!claude) return { code: 1, out: 'Claude Code is not installed. Open Signoff AI and finish Setup.' }
  return new Promise((resolve) => {
    execFile(claude, args, { cwd: o.cwd, env: o.env ?? process.env, timeout: o.timeoutMs, signal: o.signal, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0
      resolve({ code, out: (stdout || stderr || (err ? err.message : '')).trim() })
    })
  })
}
