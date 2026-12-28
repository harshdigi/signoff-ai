// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { utilityProcess } from 'electron'
import type { Readable } from 'stream'
import type { CliJob, CliProcess } from './cli-server'

// How the app runs a signoff command (out/cli/decide.cjs): as one of its own utility processes.
// - Electron's utilityProcess is a Node child of the app. It needs no RunAsNode switch, so nothing outside the app
//   can use the app's binary as a general Node (SIGNOFF-61, finding H7).
// - No stdin can be piped to a utility process: a hook's input comes in a file (cli-server.ts).
export const startCliChild = (cli: string) => (job: CliJob): CliProcess => {
  const child = utilityProcess.fork(cli, job.argv, { cwd: job.cwd, env: job.env, stdio: ['ignore', 'pipe', 'pipe'], serviceName: 'Signoff AI command' })
  return {
    stdout: child.stdout as Readable | null, stderr: child.stderr as Readable | null,
    exited: new Promise((res) => child.once('exit', (code) => res(code))),
    kill: () => void child.kill()
  }
}
