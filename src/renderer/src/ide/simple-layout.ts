// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { PLAIN } from '../../../shared/plain-words'

// The tabs a session page can show. Kept here, not in SessionPage.tsx, so plain modules and tests can use it
// without pulling in the React page.
export type SessionTab = 'chat' | 'files' | 'tests' | 'result' | 'ship' | 'monitor' | 'story' | 'decisions' | 'agents' | 'terminals' | 'map'
// The side views. Kept here, not in Sidebar.tsx, for the same reason as SessionTab.
export type View = 'decisions' | 'sessions' | 'files' | 'search' | 'run' | 'mcps' | 'workflows' | 'skills'
// A side view an add-on added: addon:<add-on id>:<view id>.
export type AddonView = `addon:${string}`

// Simple vs Pro (mirrors main/settings.ts Layout). Simple is Pro with parts hidden, never a separate screen.
// On screen the switch is "Show advanced tools": simple = off, pro = on.
export type Layout = 'simple' | 'pro'

// A session in Simple: Chat, Changes (Pro's Files changed), Questions (Pro's Decisions), Tests (the test plan) and
// Terminal, each its own tab.
export const SIMPLE_TABS: SessionTab[] = ['chat', 'files', 'decisions', 'tests', 'terminals']
// More ▸: every other tab the session has in Pro (Map β only while the project map is on), in Pro's order.
export const moreTabs = (proTabs: SessionTab[]): SessionTab[] => proTabs.filter((t) => !SIMPLE_TABS.includes(t))

// ---- the rail -----------------------------------------------------------------------------------------------
// icon: a name from ide/icons.tsx (App.tsx fails to compile on one that is not there).
export type RailIcon = 'chat' | 'inbox' | 'folder' | 'search' | 'play' | 'team' | 'spark' | 'tool'
export type RailEntry = { view: View; icon: RailIcon; label: string; title: string }

// The places used daily, in both layouts. Each shows its word under the icon. Settings sits at the bottom.
export const RAIL: readonly RailEntry[] = [
  { view: 'sessions', icon: 'chat', label: 'Sessions', title: 'Sessions: your chats with Claude in this folder' },
  { view: 'decisions', icon: 'inbox', label: PLAIN.needsYou, title: `${PLAIN.needsYou}: questions and changes waiting for your answer` },
  { view: 'files', icon: 'folder', label: 'Files', title: 'Files: browse the open folder' },
  { view: 'search', icon: 'search', label: 'Search', title: 'Search code, files, questions and chats (⌘K)' }
]
// Behind More: set up once, or used now and then.
export const MORE_VIEWS: readonly RailEntry[] = [
  { view: 'run', icon: 'play', label: 'Run', title: 'Run: servers, consoles, tests' },
  { view: 'workflows', icon: 'team', label: 'Teams', title: 'Teams: several sessions working together' },
  { view: 'skills', icon: 'spark', label: 'Skills', title: 'Skills and agents: browse, pin, create' },
  { view: 'mcps', icon: 'tool', label: 'Tools', title: 'Tools: connect Slack, GitHub and others' }
]
export const MORE_LABEL = 'More'
export const SETTINGS_LABEL = 'Settings'

export type AddonSideView = { addon: string; id: string; title: string }
export type MoreEntry = { view: View | AddonView; label: string; title: string; icon: RailIcon | null }
export const addonViewKey = (v: { addon: string; id: string }): AddonView => `addon:${v.addon}:${v.id}`

// What the More flyout lists; null: no More button (Show advanced tools is off).
// Add-on views are listed here in developer mode only. They never get a rail button of their own.
export function moreEntries(layout: Layout, developer: boolean, addonViews: readonly AddonSideView[]): MoreEntry[] | null {
  if (layout !== 'pro') return null
  const addons = developer ? addonViews.map((v) => ({ view: addonViewKey(v), label: v.title, title: `${v.title} (add-on ${v.addon})`, icon: null })) : []
  return [...MORE_VIEWS, ...addons]
}

// The words on the rail, top to bottom.
export const railLabels = (layout: Layout): string[] => [...RAIL.map((e) => e.label), ...(layout === 'pro' ? [MORE_LABEL] : []), SETTINGS_LABEL]
