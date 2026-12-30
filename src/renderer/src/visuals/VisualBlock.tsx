// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { reportFailure } from '../failure-report'
import { Component, lazy, Suspense, type ReactNode } from 'react'
import { fenceClosed, KIND_NAME, type VisualKind } from '../../../shared/visual-kinds'
import { useVisualScope } from './scope'

// A visual block in Markdown (SIGNOFF-61): chat replies, plan cards and docs all come through here (ide/CodeBlock MdCode).
// - Only this shell loads with the window. The checks and the drawing are one chunk, loaded by the first block shown.
// - While the reply is still arriving and the fence is open: a placeholder, so half a spec is never drawn or reported.
// - The chunk cannot load, or a block throws while drawing: the source is shown as text with a line saying so.
const BlockBody = lazy(() => import('./BlockBody'))

// span: where the fenced block sits in the Markdown (offsets), when the parser gave it.
export function VisualBlock({ kind, source, span }: { kind: VisualKind; source: string; span: [number, number] | null }): React.JSX.Element {
  const scope = useVisualScope()
  const open = scope.streaming && !!span && !fenceClosed(scope.source.slice(span[0], span[1]))
  if (open) return <BlockSkeleton kind={kind} />
  return <BlockBoundary kind={kind} source={source}><Suspense fallback={<BlockSkeleton kind={kind} />}><BlockBody kind={kind} source={source} /></Suspense></BlockBoundary>
}

function BlockSkeleton({ kind }: { kind: VisualKind }): React.JSX.Element {
  return (
    <div className="vb-skel" role="status" aria-label={`Drawing: ${KIND_NAME[kind]}`}>
      <span className="vb-skel-name">{KIND_NAME[kind]}</span><span className="vb-skel-bar" /><span className="vb-skel-bar short" />
    </div>
  )
}

class BlockBoundary extends Component<{ kind: VisualKind; source: string; children: ReactNode }, { failed: string | null }> {
  state = { failed: null as string | null }
  static getDerivedStateFromError(e: unknown): { failed: string } {
    return { failed: e instanceof Error ? e.message : String(e) }
  }
  componentDidCatch(e: unknown): void {
    console.error(`visual block ${this.props.kind} could not be drawn`, e)
    reportFailure(e)
  }
  render(): ReactNode {
    if (this.state.failed === null) return this.props.children
    return <div className="vb-skel failed"><span className="err">This {this.props.kind} block could not be drawn: {this.state.failed}</span><pre><code>{this.props.source}</code></pre></div>
  }
}
