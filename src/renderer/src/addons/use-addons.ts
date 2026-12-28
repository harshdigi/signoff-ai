// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { AddonsState } from '../../../shared/addon-api'
import type { CoreView } from '../../../shared/core-copy'
import { matchChord, parseChord } from './chords'
import { boardEvents, type Seen } from './board-events'
import { arrivedAsHistory } from '../board/useBoard'
import { editorTheme } from './registry'
import { addonEvents, addonRegistry, addonRuntime, setAddonNotify } from './window-addons'
import { setLanguageServerOffers } from '../ide/lsp-offers'
import type { Command } from '../ide/Palette'
import type { EditorThemeChoice } from '../ide/editor-services'

// The App's side of add-ons: lists them from main, keeps the runtime in step, and turns what they registered into
// palette commands, side views and key bindings. Board events go to add-ons from here too.
type BoardLike = Parameters<typeof boardEvents>[1]

export function useAddonContributions(): number {
  return useSyncExternalStore(addonRegistry.subscribe, addonRegistry.getVersion)
}

// The editor theme: an add-on's for this mode, else VS Code's light or dark; the same object until either changes.
export function useEditorTheme(dark: boolean): EditorThemeChoice {
  useAddonContributions()
  const name = editorTheme(addonRegistry, dark)
  return useMemo(() => ({ name, dark }), [name, dark])
}

export function useAddons(board: BoardLike | null, notify: (text: string) => void): { state: AddonsState | null; core: CoreView | null; reload: () => void; commands: Command[]; sideViews: ReturnType<typeof addonRegistry.list<'sideViews'>> } {
  const [state, setState] = useState<AddonsState | null>(null)
  const [core, setCore] = useState<CoreView | null>(null)
  const reload = useCallback(() => {
    void window.api.addons.list().then((s) => {
      setState(s)
      setLanguageServerOffers(s)
      // A code add-on you have not been asked about at this version: main asks once, in a macOS dialog. Its answer
      // comes back as an addons:changed, which lists again.
      for (const a of s.addons) if (a.ask) void window.api.addons.review(a.id, true).catch((e: unknown) => console.error(`add-on ${a.id}: could not ask`, e))
      return addonRuntime.sync(s)
    }, (e: unknown) => console.error('add-ons: could not list', e))
    void window.api.core.state().then(setCore, (e: unknown) => console.error('add-ons: could not read your copy of the app', e))
  }, [])
  // Upkeep notices (an add-on that needs a fix, a build rolled back): shown once, then marked seen in main.
  useEffect(() => {
    if (!core?.notices.length) return
    notify(core.notices.map((n) => n.line).join(' · '))
    for (const n of core.notices) void window.api.addons.noticeSeen(n.key)
  }, [core, notify])
  useEffect(() => setAddonNotify(notify), [notify])
  useEffect(() => {
    reload()
    return window.api.addons.onChanged(reload)
  }, [reload])
  const version = useAddonContributions()
  // Key bindings: a chord runs the add-on's own command with that id.
  useEffect(() => {
    const binds = addonRegistry.list('keys').map((k) => ({ ...k, parsed: parseChord(k.chord) }))
    if (!binds.length) return
    const on = (e: KeyboardEvent): void => {
      const b = binds.find((x) => matchChord(x.parsed, e))
      const cmd = b && addonRegistry.list('commands').find((c) => c.addon === b.addon && c.id === b.commandId)
      if (!cmd) return
      e.preventDefault()
      cmd.run()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [version])
  // Board events (best-effort; see board-events.ts).
  const seen = useRef<Seen>(null)
  useEffect(() => {
    if (!board) return
    const r = boardEvents(seen.current, board, arrivedAsHistory)
    seen.current = r.seen
    for (const ev of r.events) addonEvents.emit(ev.name, ev.payload as never)
  }, [board])
  // turnEnded: the chat went from busy to idle (best-effort: chat sessions only, not terminals).
  useEffect(() => {
    const busy = new Map<string, boolean>()
    return window.api.chat.onStatus((s) => {
      if (busy.get(s.session) && !s.busy) addonEvents.emit('turnEnded', { session: s.session })
      busy.set(s.session, s.busy)
    })
  }, [])
  const commands = useMemo<Command[]>(() => addonRegistry.list('commands').map((c) => ({ id: `addon:${c.addon}:${c.id}`, label: c.title, detail: `add-on ${c.addon}`, run: c.run })), [version]) // eslint-disable-line react-hooks/exhaustive-deps -- version is the registry's change counter
  const sideViews = useMemo(() => addonRegistry.list('sideViews'), [version]) // eslint-disable-line react-hooks/exhaustive-deps -- same
  return { state, core, reload, commands, sideViews }
}
