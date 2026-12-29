// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'
import type { DecisionSnapshot } from '../../../shared/addon-api'
import { fileIconView, type SideViewEntry } from './registry'
import { languageOf } from '../ide/languages'
import type { IconFont, IconView } from './icon-theme'
import { useAddonContributions } from './use-addons'
import { addonCards, addonFrames, addonRegistry, addonRuntime } from './window-addons'

// The places add-ons show in the window (SIGNOFF-61). No add-on code or markup reaches these components:
// - a side view is the add-on's own frame, laid over the area below the title (frame-dom.ts);
// - a card section is text the frame sent, drawn here as text under the add-on's name.

// The title is the app's; the area under it is where the add-on's frame is placed while this is on screen.
export function AddonSideView({ addon, view }: { addon: string; view: SideViewEntry }): React.JSX.Element {
  const area = useRef<HTMLDivElement>(null)
  useAddonContributions()
  const handle = addonRegistry.list('sideViews').find((s) => s.addon === addon && s.view.id === view.id)?.handle
  useEffect(() => {
    if (!area.current || handle === undefined) return
    return addonFrames.showView(addon, handle, area.current)
  }, [addon, handle])
  return (
    <>
      <div className="side-title">{view.title.toUpperCase()}</div>
      <div ref={area} className="side-body addon-view" />
    </>
  )
}

export function AddonCardSections({ decision }: { decision: DecisionSnapshot }): React.JSX.Element | null {
  useAddonContributions()
  const sections = addonRegistry.list('cardSections')
  if (!sections.length) return null
  return (
    <>
      {sections.map((s) => <CardSection key={`${s.addon}:${s.section}`} addon={s.addon} name={s.name} section={s.section} decision={decision} />)}
    </>
  )
}

// Asks the add-on's frame for this card's lines, and shows what it sent. Text nodes only: nothing here is markup.
function CardSection({ addon, name, section, decision }: { addon: string; name: string; section: number; decision: DecisionSnapshot }): React.JSX.Element | null {
  const snapshot = JSON.stringify(decision)
  useEffect(() => {
    const session = addonRuntime.session(addon)
    if (!session) return
    session.card(section, decision.id, JSON.parse(snapshot) as DecisionSnapshot)
    return () => session.cardGone(section, decision.id)
  }, [addon, section, decision.id, snapshot])
  useSyncExternalStore(addonCards.subscribe, addonCards.getVersion)
  const lines = addonCards.get(addon, section, decision.id)
  if (!lines.length) return null
  // One box per add-on, named by the app: its name and id as the app knows them, and that the words are not the
  // app's or Claude's. Every line is inside that box (styles: ide.css "Lines an add-on adds to a card").
  return (
    <div className="addon-card-section" role="note" aria-label={`From the add-on ${name}`}>
      <div className="addon-card-from">From the add-on <b>{name}</b> ({addon}) · not from Signoff AI or Claude</div>
      {lines.map((l, i) => <div key={i} className={`addon-card-line ${l.kind}`}>{l.kind === 'item' ? '• ' : ''}{l.text}</div>)}
    </div>
  )
}

// Icon theme fonts, added to the page once each (font-src allows 'self', data: and signoff-addon:).
const loadedFonts = new Set<string>()
function loadFont(f: IconFont): void {
  if (loadedFonts.has(f.family)) return
  loadedFonts.add(f.family)
  const face = new FontFace(f.family, `url("${f.url}") format("${f.format}")`, { weight: f.weight ?? 'normal', style: f.style ?? 'normal' })
  face.load().then((loaded) => document.fonts.add(loaded), (e: unknown) => console.warn(`icon font ${f.family} did not load`, e)) // icons then show as blanks
}

function fontsFor(view: IconView): void {
  if (view.kind !== 'glyph') return
  const themes = [...addonRegistry.list('iconThemes').map((t) => t.theme), ...(addonRegistry.appIconTheme() ? [addonRegistry.appIconTheme()!] : [])]
  for (const t of themes) for (const f of t.fonts) if (f.family === view.font) loadFont(f)
}

// A file's icon: an add-on's own, then an add-on's icon theme, then the app's built-in Seti theme; `fallback` (each
// list's plain mark) when none has one.
export function FileIcon({ path, folder, fallback = null }: { path: string; folder?: boolean; fallback?: ReactNode }): React.JSX.Element | null {
  useAddonContributions()
  const view = fileIconView(addonRegistry, path, !!folder, { dark: matchMedia('(prefers-color-scheme: dark)').matches, languageOf })
  if (!view) return <>{fallback}</>
  if (view.kind === 'img') return <img className="file-icon" src={view.url} alt="" aria-hidden="true" />
  fontsFor(view)
  return <span className="file-icon glyph" aria-hidden="true" style={{ fontFamily: view.font, color: view.color, fontSize: view.size }}>{view.char}</span>
}
