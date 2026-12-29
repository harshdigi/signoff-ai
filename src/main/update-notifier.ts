// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AccessView } from '../shared/access-view'
import { noticeLine } from '../shared/access-view'
import type { Store } from './store'

// A macOS notification about an update, for when the line in the window (Access.tsx) is not being looked at.
// - Once per new version, and once more in the last day before the version you have stops.
// - Looked at after every access check: at start and every 6 hours.
// - Window focused: the line is on screen, so it counts as told.
// - Setting off (showNeedNotices): nothing is told, and nothing is marked as told. The line in the window stays.
export const LAST_DAY_MS = 24 * 3600_000
const KEY = 'updates-told' // its own row in settings: the last version and the last deadline told

type Told = { version: string | null; deadline: string | null }
type Deps = {
  view: () => AccessView
  focused: () => boolean
  enabled: () => boolean
  notify: (title: string, body: string) => void
  now?: () => number
}

export class UpdateNotifier {
  constructor(private db: Store, private deps: Deps) {}

  check(): void {
    const view = this.deps.view()
    if (!view.on || !view.notice || view.notice.kind === 'payment-soon' || !this.deps.enabled()) return
    const { notice } = view
    const told = this.told()
    // The deadline is part of what was told: a date you move is told again on its own last day.
    const lastDay = notice.kind === 'update-soon' && Date.parse(notice.from) - (this.deps.now ?? Date.now)() <= LAST_DAY_MS
    const deadline = lastDay ? `${notice.version} ${notice.from}` : told.deadline
    if (told.version === notice.version && told.deadline === deadline) return
    this.save({ version: notice.version, deadline })
    if (!this.deps.focused()) this.deps.notify(lastDay ? 'Signoff AI: update needed' : 'Signoff AI: new version', noticeLine(view)!.text)
  }

  private told(): Told {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined
    return row ? (JSON.parse(row.value) as Told) : { version: null, deadline: null }
  }

  private save(told: Told): void {
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(told))
  }
}
