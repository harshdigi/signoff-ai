// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// The window's side of the language-server host (main/lsp-host.ts), over IPC. Only these LSP methods pass: main
// starts and stops servers itself, and definition / references come back as places in the open folder's repos.
export const LSP_REQUESTS = ['textDocument/hover', 'textDocument/documentSymbol'] as const
export const LSP_LOCATION_REQUESTS = ['textDocument/definition', 'textDocument/references'] as const
export const LSP_NOTIFICATIONS = ['textDocument/didOpen', 'textDocument/didChange', 'textDocument/didClose', 'textDocument/didSave'] as const
export type LspRequest = (typeof LSP_REQUESTS)[number]
export type LspLocationRequest = (typeof LSP_LOCATION_REQUESTS)[number]
export type LspNotification = (typeof LSP_NOTIFICATIONS)[number]

export type LspOpened = { key: string; capabilities: Record<string, unknown> }
export type LspPosition = { line: number; character: number }
export type LspRange = { start: LspPosition; end: LspPosition }
export type LspDiagnostic = { range: LspRange; severity?: number; message: string; source?: string }
export type LspEvent =
  | { key: string; type: 'stopped'; reason: string }
  | { key: string; type: 'diagnostics'; uri: string; diagnostics: LspDiagnostic[] }
export type LspSpot = { root: string; path: string; line: number; text: string }
export type LspSpots = { hits: LspSpot[]; truncated: boolean }
