// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { Component, Suspense, type ReactNode } from 'react'
import { reportFailure } from '../failure-report'

// A part of the window whose code is its own chunk (the editor, the map), loaded the first time it is shown.
// - Until the chunk arrives: "Loading…", the line these parts show while they read their own data.
// - The chunk cannot be loaded, or the part throws while drawing: a line says so (and the console has the error);
//   the rest of the window keeps working. Without this React takes the whole window down.
export class LazyPart extends Component<{ name: string; children: ReactNode }, { failed: string | null }> {
  state = { failed: null as string | null }
  static getDerivedStateFromError(e: unknown): { failed: string } {
    return { failed: e instanceof Error ? e.message : String(e) }
  }
  componentDidCatch(e: unknown): void {
    console.error(`${this.props.name} could not be shown`, e)
    reportFailure(e)
  }
  render(): ReactNode {
    if (this.state.failed) return <p className="err pad">{this.props.name} could not be shown: {this.state.failed}</p>
    return <Suspense fallback={<p className="empty pad">Loading…</p>}>{this.props.children}</Suspense>
  }
}
