// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { Menu } from './Menu'
import { PLAIN } from './plain-words'
import type { SessionTab } from './SessionPage'
import { moreTabs, SIMPLE_TABS } from './simple-layout'

// A session's tab bar in Simple: Chat, Changes, Questions, Tests, Terminal; More ▸ opens any other tab in place.
// The Claude asks chip sits at the right of the bar in both layouts (SessionPage).
// tabs: the session's Pro tabs [id, name, count], so names and counts stay the same as in Pro.
const TOUR_MARK: Partial<Record<SessionTab, string>> = { files: 'changes', decisions: 'questions' }

export default function SimpleTabs({ tab, setTab, tabs }: {
  tab: SessionTab; setTab: (t: SessionTab) => void; tabs: [SessionTab, string, number | null][]
}): React.JSX.Element {
  const count = (k: SessionTab): number | null => tabs.find(([t]) => t === k)?.[2] ?? null
  const more = moreTabs(tabs.map(([t]) => t))
  const inMore = more.includes(tab)
  return (
    <>
      {SIMPLE_TABS.map((k) => {
        const n = count(k)
        return (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)} data-tour={TOUR_MARK[k]}>
            {PLAIN.tab[k as keyof typeof PLAIN.tab]}{n !== null && <span className={k === 'decisions' ? 'count' : 'n'}>{n}</span>}
          </button>
        )
      })}
      <Menu className="simple-more" trigger={({ toggle }) => (
        <button className={inMore ? 'on' : ''} title={`More tabs for this session: ${more.map((k) => tabs.find(([t]) => t === k)?.[1]).join(', ')}`} onClick={toggle}>
          More ▸{inMore && ` ${tabs.find(([t]) => t === tab)?.[1]}`}
        </button>
      )}>
        {more.map((k) => {
          const [, name, n] = tabs.find(([t]) => t === k)!
          return <div key={k} onClick={() => setTab(k)}>{name}{n !== null && <span className="meta"> {n}</span>}</div>
        })}
      </Menu>
    </>
  )
}
