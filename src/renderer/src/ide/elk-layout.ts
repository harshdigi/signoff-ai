// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import ELK, { type ElkNode } from 'elkjs/lib/elk-api'
import elkWorker from 'elkjs/lib/elk-worker.min.js?raw'

// ELK runs in a web worker, off the UI thread (Map β, SIGNOFF-51).
// - The worker script is elkjs's own build, started from a Blob (the CSP allows blob: workers), so it runs as shipped.
// - One worker for the window, started on the first layout. Loaded on demand: this module is imported lazily.
let elk: InstanceType<typeof ELK> | null = null

export function layout(graph: ElkNode): Promise<ElkNode> {
  if (!elk) {
    const url = URL.createObjectURL(new Blob([elkWorker], { type: 'text/javascript' }))
    elk = new ELK({ workerFactory: () => new Worker(url) })
  }
  return elk.layout(graph)
}
