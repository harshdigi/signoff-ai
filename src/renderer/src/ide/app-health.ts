// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// App health (Settings → General): one line anyone can read, from the same process list as Extensions & health.
export type HealthProc = { kind: string; cpu: number; memMB: number }
export type Health = { cpu: number; memMB: number; sessions: number }

export const mb = (n: number): string => (n >= 1024 ? `${(n / 1024).toFixed(1)} GB` : `${Math.round(n)} MB`)

// Everything the app runs, summed; a session row counts as one running session.
export function appHealth(processes: readonly HealthProc[]): Health {
  return {
    cpu: Math.round(processes.reduce((n, p) => n + p.cpu, 0)),
    memMB: processes.reduce((n, p) => n + p.memMB, 0),
    sessions: processes.filter((p) => p.kind === 'session').length
  }
}

export const healthLine = (h: Health): string =>
  `CPU ${h.cpu}% · ${mb(h.memMB)} of memory · ${h.sessions === 0 ? 'no sessions running' : h.sessions === 1 ? '1 session running' : `${h.sessions} sessions running`}`
