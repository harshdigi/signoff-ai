// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import * as monaco from 'monaco-editor'
import { useEffect, useRef } from 'react'
import { setEditorTheme, useEditorServices, type EditorThemeChoice } from './editor-services'

// Monaco's diff editor on VS Code's services, mounted directly (the app no longer uses @monaco-editor/react).
// - The two sides are in-memory models, updated in place when the texts change.
// - onMount runs once per mount, with the editor; it is disposed on unmount.
type Props = {
  original: string; modified: string; language: string; theme: EditorThemeChoice
  options: monaco.editor.IDiffEditorConstructionOptions
  onMount: (ed: monaco.editor.IStandaloneDiffEditor) => void
}

export default function DiffView({ original, modified, language, theme, options, onMount }: Props): React.JSX.Element {
  const services = useEditorServices()
  const host = useRef<HTMLDivElement>(null)
  const ed = useRef<monaco.editor.IStandaloneDiffEditor | null>(null)
  const models = useRef<{ original: monaco.editor.ITextModel; modified: monaco.editor.ITextModel } | null>(null)
  const mounted = useRef(onMount)
  useEffect(() => {
    if (services !== 'ready' || !host.current) return
    const m = { original: monaco.editor.createModel(original, language), modified: monaco.editor.createModel(modified, language) }
    const e = monaco.editor.createDiffEditor(host.current, options)
    e.setModel(m)
    models.current = m
    ed.current = e
    mounted.current(e)
    return () => {
      e.dispose()
      m.original.dispose()
      m.modified.dispose()
      ed.current = null
      models.current = null
    }
  }, [services]) // eslint-disable-line react-hooks/exhaustive-deps -- texts and options follow below
  useEffect(() => {
    const m = models.current
    if (!m) return
    if (m.original.getValue() !== original) m.original.setValue(original)
    if (m.modified.getValue() !== modified) m.modified.setValue(modified)
    monaco.editor.setModelLanguage(m.original, language)
    monaco.editor.setModelLanguage(m.modified, language)
  }, [original, modified, language, services])
  useEffect(() => { ed.current?.updateOptions(options) }, [options])
  useEffect(() => void setEditorTheme(theme), [theme])
  if (typeof services === 'object') return <p className="err pad">{services.error}</p>
  return <div ref={host} style={{ height: '100%' }} />
}
