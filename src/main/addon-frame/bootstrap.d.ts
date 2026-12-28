// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Types for bootstrap.js, for the tests that run it in Node. The frame itself gets the .js as it is.
import type { CardLine, SignoffApi } from '../../shared/addon-api'

export type FramePort = { postMessage(msg: unknown): void; onmessage: ((e: { data: unknown }) => void) | null; start?: () => void }
export type FrameEnv = {
  port: FramePort
  init: { id: string; version: string; apiVersion: number; entry: string; frameUrl: string; permissions: string[]; settings: Record<string, unknown> }
  entryUrl: string
  importModule: (url: string) => Promise<unknown>
  document?: unknown
  MutationObserver?: unknown
}
export function linesOf(el: unknown): CardLine[]
export function createFrameRuntime(env: FrameEnv): { signoff: SignoffApi; start(): Promise<void>; receive(msg: unknown): void; fail(e: unknown): void }
