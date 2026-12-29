// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import * as monaco from 'monaco-editor'
import { useSyncExternalStore } from 'react'
import { diskVerdict, saveVerdict } from './buffer-state'
import { dirtyFiles, onCloseBuffer, onUnsaved } from './open-buffers'
import { saveEach } from '../../../shared/unsaved'
import { bindLanguageServer, notifySaved } from './lsp-monaco'
import { languageOf } from './languages'
import { base, errText, tabKey } from './types'

// The text of each open file tab, kept while the tab is open (switching tabs unmounts the view, not the edits).
// - The model's uri is the file's own (file:///root/path), so its language and its language server follow the path.
// - Unsaved: the model's version differs from the one last saved or read (undo back to it is clean again).
// - Save goes through main's code:write (inside the open folder's repos, atomic, mode kept).
export type FileBuffer = {
  key: string; root: string; path: string; model: monaco.editor.ITextModel
  base: string; saved: number; conflict: string | null // the disk's text while it asks Reload / Keep mine
  parts: monaco.IDisposable[]; listeners: Set<() => void>
}
const buffers = new Map<string, FileBuffer>()

export const fileKey = (root: string, path: string): string => tabKey({ kind: 'file', root, path })
export const isDirty = (b: FileBuffer): boolean => b.model.getAlternativeVersionId() !== b.saved

function changed(b: FileBuffer): void {
  dirtyFiles.set(b.key, isDirty(b))
  for (const l of b.listeners) l()
}

// Call once the editor services run. Reuses the buffer of a tab that is still open.
export function openBuffer(root: string, path: string, text: string): FileBuffer {
  const key = fileKey(root, path)
  const have = buffers.get(key)
  if (have) return have
  const uri = monaco.Uri.file(`${root}/${path}`)
  const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(text, languageOf(path), uri)
  const b: FileBuffer = { key, root, path, model, base: text, saved: model.getAlternativeVersionId(), conflict: null, parts: [], listeners: new Set() }
  b.parts.push(model.onDidChangeContent(() => changed(b)), bindLanguageServer(model, root))
  buffers.set(key, b)
  return b
}

// A closed tab drops its buffer (Editor.tsx, through open-buffers.ts).
onCloseBuffer((key) => {
  const b = buffers.get(key)
  if (!b) return
  buffers.delete(key)
  for (const p of b.parts) p.dispose()
  b.model.dispose()
  dirtyFiles.set(key, false)
})

function replaceText(b: FileBuffer, text: string): void {
  b.model.pushEditOperations([], [{ range: b.model.getFullModelRange(), text }], () => null) // kept on the undo stack
  b.base = text
  b.saved = b.model.getAlternativeVersionId()
  b.conflict = null
  changed(b)
}

// The file may have changed on disk (a repo change, or the view shown again).
export async function checkDisk(b: FileBuffer): Promise<void> {
  const disk = await window.api.code.read(b.root, b.path)
  const verdict = diskVerdict(disk, b.base, b.model.getValue(), isDirty(b))
  if (verdict === 'reload') replaceText(b, disk)
  else if (verdict === 'adopt') { b.base = disk; b.saved = b.model.getAlternativeVersionId(); b.conflict = null; changed(b) }
  else if (verdict === 'conflict' && b.conflict !== disk) { b.conflict = disk; changed(b) }
}

export async function saveBuffer(b: FileBuffer): Promise<'saved' | 'conflict'> {
  const disk = await window.api.code.read(b.root, b.path)
  if (saveVerdict(disk, b.base) === 'conflict' && disk !== b.model.getValue()) {
    b.conflict = disk
    changed(b)
    return 'conflict'
  }
  const text = b.model.getValue()
  const version = b.model.getAlternativeVersionId()
  await window.api.code.write(b.root, b.path, text)
  b.base = text
  b.saved = version
  b.conflict = null
  notifySaved(b.model)
  changed(b)
  return 'saved'
}

// The question on quit (shared/unsaved.ts): the unsaved files as shown there, and Save all through saveBuffer.
const unsavedBuffers = (): FileBuffer[] => [...buffers.values()].filter(isDirty)
const shownPath = (b: FileBuffer): string => `${base(b.root)}/${b.path}`
onUnsaved({ paths: () => unsavedBuffers().map(shownPath), saveAll: () => saveEach(unsavedBuffers(), saveBuffer, shownPath, errText) })

export function reloadFromDisk(b: FileBuffer): void {
  if (b.conflict !== null) replaceText(b, b.conflict)
}

// Keep your edits: the disk's text becomes the base, so the next Save writes over it.
export function keepMine(b: FileBuffer): void {
  if (b.conflict === null) return
  b.base = b.conflict
  b.conflict = null
  changed(b)
}

// Re-renders a view when its buffer's unsaved or conflict state changes.
export function useBufferState(b: FileBuffer | null): { dirty: boolean; conflict: boolean } {
  const snap = useSyncExternalStore(
    (fn) => { if (!b) return () => {}; b.listeners.add(fn); return () => b.listeners.delete(fn) },
    () => (b ? `${isDirty(b)}|${b.conflict !== null}` : 'false|false')
  )
  const [dirty, conflict] = snap.split('|')
  return { dirty: dirty === 'true', conflict: conflict === 'true' }
}
