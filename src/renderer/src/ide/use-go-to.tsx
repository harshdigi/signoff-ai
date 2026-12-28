// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { editor as MonacoEditor } from 'monaco-editor'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { attachGoTo, goTo, type Peek } from './go-to'
import PeekList from './GoToPeek'

// Navigation for one file view or diff: attach(editor, ...) on mount, and the list of several definitions or the
// references, drawn under the word.
export function useGoTo(): { attach: (ed: MonacoEditor.IStandaloneCodeEditor, root: string, path: string, inPlace: boolean) => void; peek: React.ReactNode } {
  const [peek, setPeek] = useState<(Peek & { ed: MonacoEditor.IStandaloneCodeEditor; id: number }) | null>(null)
  const shown = useRef(0) // each list starts fresh (first row picked, focused)
  const undo = useRef<(() => void)[]>([])
  useEffect(() => () => { for (const u of undo.current) u() }, [])
  const attach = useCallback((ed: MonacoEditor.IStandaloneCodeEditor, root: string, path: string, inPlace: boolean) => {
    undo.current.push(attachGoTo(ed, { root, path }, inPlace, (p) => setPeek({ ...p, ed, id: ++shown.current })))
  }, [])
  const list = peek && <PeekList key={peek.id} peek={peek} close={() => setPeek(null)} pick={(h) => { setPeek(null); goTo(peek.ed, h) }} />
  return { attach, peek: list && createPortal(list, document.body) }
}

