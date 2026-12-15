// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// The tabs a session page can show. Kept here, not in SessionPage.tsx, so plain modules and tests can use it
// without pulling in the React page.
export type SessionTab = 'chat' | 'files' | 'tests' | 'ship' | 'monitor' | 'story' | 'decisions' | 'agents' | 'terminals' | 'map'
// The side views. Kept here, not in Sidebar.tsx, for the same reason as SessionTab below.
export type View = 'decisions' | 'sessions' | 'search' | 'run' | 'mcps' | 'workflows' | 'skills' | 'background'

// Simple vs Pro (mirrors main/settings.ts Layout). Simple is Pro with parts hidden, never a separate screen.
export type Layout = 'simple' | 'pro'

// A session in Simple: three tabs. Changes is Pro's Files changed plus the Test plan; Questions is Pro's Decisions.
export const SIMPLE_TABS: SessionTab[] = ['chat', 'files', 'decisions']
export const IN_CHANGES: SessionTab[] = ['tests']
// More ▸: every other tab the session has in Pro (Map β only while God mode is on), in Pro's order.
export const moreTabs = (proTabs: SessionTab[]): SessionTab[] => proTabs.filter((t) => !SIMPLE_TABS.includes(t) && !IN_CHANGES.includes(t))

// Every side view, in the Pro rail's order: [view, icon, title]. Pro draws them all on its rail.
export const SIDE_VIEWS = [['sessions', 'chat', 'Sessions'], ['decisions', 'decisions', 'Decisions: what waits on you'], ['search', 'search', 'Search: code, files, decisions, chats (⌘K)'], ['run', 'play', 'Run: servers, consoles, tests'], ['workflows', 'team', 'Teams: team setups and routines'], ['skills', 'spark', 'Skills & agents'], ['mcps', 'tool', 'Tools (MCP servers): Slack, GitHub and others'], ['background', 'pulse', 'Background: what the app runs, CPU and memory']] as const satisfies readonly (readonly [View, string, string])[]
// Simple's rail has Sessions and Settings; these open from ⌘K instead.
export const hiddenViews = (): { view: View; title: string }[] => SIDE_VIEWS.filter(([v]) => v !== 'sessions').map(([view, , title]) => ({ view, title: title.replace(' (⌘K)', '') }))
