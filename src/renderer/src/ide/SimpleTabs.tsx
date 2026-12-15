// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import AutonomyPanel from '../chat/AutonomyPanel'
import DiscussSwitch from '../chat/DiscussSwitch'
import GodModeSwitch from './GodModeSwitch'
import { Menu } from './Menu'
import { PLAIN } from './plain-words'
import type { SessionTab } from './SessionPage'
import { IN_CHANGES, moreTabs, SIMPLE_TABS } from './simple-layout'
import type { useGodMode } from './use-god-mode'

// A session's tab bar in Simple: Chat, Changes, Questions; More ▸ opens any other tab in place;
// ⋯ holds the advanced switches (Discuss/Decide, autonomy, God mode). Their defaults are unchanged.
// tabs: the session's Pro tabs [id, name, count], so names and counts stay the same as in Pro.
const TOUR_MARK: Partial<Record<SessionTab, string>> = { files: 'changes', decisions: 'questions' }

export default function SimpleTabs({ tab, setTab, tabs, god, session }: {
  tab: SessionTab; setTab: (t: SessionTab) => void; tabs: [SessionTab, string, number | null][]
  god: ReturnType<typeof useGodMode>; session: string | null
}): React.JSX.Element {
  const count = (k: SessionTab): number | null => tabs.find(([t]) => t === k)?.[2] ?? null
  const more = moreTabs(tabs.map(([t]) => t))
  const inMore = more.includes(tab)
  // Test plan (Pro's own tab) is part of Changes here.
  const lit = IN_CHANGES.includes(tab) ? 'files' : tab
  return (
    <>
      {SIMPLE_TABS.map((k) => {
        const n = count(k)
        return (
          <button key={k} className={lit === k ? 'on' : ''} onClick={() => setTab(k)} data-tour={TOUR_MARK[k]}>
            {PLAIN.tab[k as keyof typeof PLAIN.tab]}{n !== null && <span className={k === 'decisions' ? 'count' : 'n'}>{n}</span>}
          </button>
        )
      })}
      <Menu className="simple-more" trigger={({ toggle }) => (
        <button className={inMore ? 'on' : ''} title="Story, Ship, Monitor, Agents, Terminals and more" onClick={toggle}>
          More ▸{inMore && ` ${tabs.find(([t]) => t === tab)?.[1]}`}
        </button>
      )}>
        {more.map((k) => {
          const [, name, n] = tabs.find(([t]) => t === k)!
          return <div key={k} onClick={() => setTab(k)}>{name}{n !== null && <span className="meta"> {n}</span>}</div>
        })}
      </Menu>
      <span className="tabs-right">
        <Menu align="right" panelClass="advanced-menu" closeOnPick={false} trigger={({ toggle }) => <button className="sm" title="Advanced: Discuss or Decide, autonomy, God mode" onClick={toggle}>⋯</button>}>
          <div className="dd-head">Advanced</div>
          <div className="dd-control"><span>Talk first, or post decisions</span><DiscussSwitch session={session} /></div>
          <div className="dd-control"><span>What Claude may decide alone</span><AutonomyPanel session={session} place="inline" /></div>
          {(god.mode?.beta || god.err) && <div className="dd-control"><span>Project map (beta)</span><GodModeSwitch {...god} /></div>}
        </Menu>
      </span>
    </>
  )
}
