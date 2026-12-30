// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { OwnHost } from './own-host'
import type { AttachCommand, HostedPane, SessionHost, SessionKey, SessionStart } from './session-host'
import type { HostKind } from './settings'
import type { TerminalProcess } from './terminals'
import { TmuxMissing, type Tmux } from './tmux'

// tmux does not run on Windows: sessions are always on Signoff's own host there, whatever was saved.
export const sessionHostKind = (saved: HostKind, platform: NodeJS.Platform = process.platform): HostKind => (platform === 'win32' ? 'own' : saved)

// Both hosts as one (SIGNOFF-70). The setting decides only where a new session starts; a running one stays on the host
// it started on, and is found there by its name.
export class SessionHosts implements SessionHost {
  constructor(private tmux: Tmux, private own: OwnHost, private kind: () => HostKind) {}

  private of(name: string): SessionHost {
    return this.own.has(name) ? this.own : this.tmux
  }

  // Without tmux on this Mac there are no tmux sessions. With tmux chosen, a missing tmux is still an error.
  private ifTmux<T>(ask: () => T, none: T): T {
    try {
      return ask()
    } catch (e) {
      if (e instanceof TmuxMissing && this.kind() === 'own') return none
      throw e
    }
  }

  // Never falls back to the other host: a start that fails says why.
  start(name: string, o: SessionStart): void {
    (this.kind() === 'own' ? this.own : this.tmux).start(name, o)
  }

  has(name: string): boolean {
    return this.own.has(name) || this.ifTmux(() => this.tmux.has(name), false)
  }

  panes(): HostedPane[] {
    return [...this.own.panes(), ...this.ifTmux(() => this.tmux.panes(), [])]
  }

  stop(name: string): void {
    if (this.own.has(name)) this.own.stop(name)
    else this.ifTmux(() => this.tmux.stop(name), undefined)
  }

  type(name: string, text: string): void { this.of(name).type(name, text) }
  key(name: string, key: SessionKey): void { this.of(name).key(name, key) }
  screen(name: string): string[] { return this.of(name).screen(name) }
  screenWithoutDim(name: string): string[] { return this.of(name).screenWithoutDim(name) }
  screenNow(name: string): string[] | null { return this.own.screenNow(name) }
  attach(name: string): AttachCommand { return this.of(name).attach(name) }
  view(name: string): TerminalProcess | null { return this.own.has(name) ? this.own.view(name) : null }
  repaint(clientPid: number): void { this.tmux.repaint(clientPid) }

  serverStartedAt(): number | null {
    const starts = [this.own.serverStartedAt(), this.ifTmux(() => this.tmux.serverStartedAt(), null)].filter((t) => t !== null)
    return starts.length ? Math.min(...starts) : null
  }

  stopServer(): void {
    this.own.stopServer()
    this.ifTmux(() => this.tmux.stopServer(), undefined)
  }
}
