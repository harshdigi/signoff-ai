// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AddonInfo, AddonsState, Disposable } from '../../../shared/addon-api'
import type { FrameSession, SessionHooks } from './frame-broker'

// Starts and stops add-ons in the window (SIGNOFF-59 step 1, SIGNOFF-61). Pure TS: frames and host calls are ports.
// - sync(state) makes the running set match what main lists: ready add-ons run, at their current hash;
// - a code add-on runs in its own closed frame (openFrame); a data-only one has no frame: its JSON is applied here;
// - a changed hash restarts it (deactivate, everything it registered removed, a new frame);
// - a failed start, 3 errors, or breaking the frame's rules stops it and shows a notice; main rolls it back;
// - safe mode stops everything.
export type CrashPhase = 'activate' | 'runtime' | 'abuse'
export type HostPort = {
  loaded(id: string, hash: string): Promise<void>
  crashed(id: string, message: string, phase: CrashPhase): Promise<{ disabled: boolean; rolledBack: boolean; crashes: number }>
}
export type RuntimeDeps = {
  // Makes the add-on's frame and its session. session.activated settles when the add-on started, or failed to.
  openFrame: (info: AddonInfo, hooks: SessionHooks) => FrameSession
  // The JSON contributions in addon.json, applied by the page. Rejects when a file is bad.
  applyData: (info: AddonInfo) => Promise<Disposable>
  host: HostPort
  notify: (text: string) => void
}
type Running = { hash: string; name: string; session: FrameSession | null; data: Disposable | null }

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export class AddonRuntime {
  private running = new Map<string, Running>()
  private chain: Promise<void> = Promise.resolve()

  constructor(private deps: RuntimeDeps) {}

  sync(state: AddonsState): Promise<void> {
    const next = this.chain.then(() => this.syncNow(state))
    this.chain = next.catch((e: unknown) => console.error('add-ons: sync failed', e))
    return next
  }

  ids(): string[] {
    return [...this.running.keys()]
  }

  // The running frame of a code add-on, for the page's own parts (a side view to show, a card to fill).
  session(id: string): FrameSession | null {
    return this.running.get(id)?.session ?? null
  }

  stopAll(): Promise<void> {
    return this.sync({ safeMode: true, dir: '', addons: [], activity: [], changes: [] })
  }

  private async syncNow(state: AddonsState): Promise<void> {
    const want = state.safeMode ? [] : state.addons.filter((a) => a.status === 'ready' && a.manifest && a.hash)
    for (const [id, r] of [...this.running]) if (!want.some((a) => a.id === id && a.hash === r.hash)) await this.stop(id)
    for (const a of want) if (!this.running.has(a.id)) await this.start(a)
  }

  private async start(info: AddonInfo): Promise<void> {
    const id = info.id
    const name = info.manifest?.name ?? id
    const r: Running = { hash: info.hash!, name, session: null, data: null }
    // Kept before it starts: anything it registers is tracked, and removed if the start fails.
    this.running.set(id, r)
    try {
      if (info.manifest?.contributes) r.data = await this.deps.applyData(info)
      if (!info.dataOnly) {
        r.session = this.deps.openFrame(info, { onError: (e) => this.crash(id, r, e, 'runtime'), onAbuse: (why) => this.crash(id, r, why, 'abuse') })
        await r.session.activated
      }
    } catch (e) {
      // Already gone: it broke the rules while starting, and crash() reported that.
      if (this.running.get(id) !== r) return
      this.drop(id, r)
      const out = await this.deps.host.crashed(id, errorText(e), 'activate')
      this.deps.notify(`Add-on ${name} failed to start and was switched off${out.rolledBack ? ', back to its last good version' : ''}: ${errorText(e)}`)
      return
    }
    await this.deps.host.loaded(id, info.hash!)
  }

  private async stop(id: string): Promise<void> {
    const r = this.running.get(id)
    if (!r) return
    this.running.delete(id)
    await r.session?.stop() // asks its deactivate, then removes its parts either way
    r.data?.dispose()
  }

  private drop(id: string, r: Running): void {
    if (this.running.get(id) === r) this.running.delete(id)
    r.session?.end()
    r.data?.dispose()
  }

  private crash(id: string, r: Running, e: unknown, phase: 'runtime' | 'abuse'): void {
    if (this.running.get(id) !== r) return
    console.error(`add-on ${id}:`, e)
    // Broke the rules: its frame is gone already (the session ended itself); forget it before main answers.
    if (phase === 'abuse') this.drop(id, r)
    void this.deps.host.crashed(id, errorText(e), phase).then((out) => {
      if (!out.disabled) return
      if (phase === 'runtime') this.chain = this.chain.then(() => (this.running.get(id) === r ? this.stop(id) : undefined))
      this.deps.notify(phase === 'abuse'
        ? `Add-on ${r.name} was switched off: ${errorText(e)}.`
        : `Add-on ${r.name} crashed ${out.crashes} times and was switched off${out.rolledBack ? ', back to its last good version' : ''}.`)
    }, (err: unknown) => console.error(`add-on ${id}: could not report a crash`, err))
  }
}
