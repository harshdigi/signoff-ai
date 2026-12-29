// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Line icons for visual blocks, on the app's 24×24 grid (ide/icons.tsx). Loaded with the blocks, not with the window.
const PATHS = {
  // block kinds
  flow: <><rect x="3" y="4" width="8" height="6" rx="1.5" /><rect x="13" y="14" width="8" height="6" rx="1.5" /><path d="M11 7h3.5a2.5 2.5 0 0 1 2.5 2.5V14" /></>,
  walkthrough: <path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14" />,
  compare: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M9.5 4.5v15M15 4.5v15M3.5 9.5h17" /></>,
  chart: <path d="M5 20v-8M11 20V5M17 20v-11M3 20h18" />,
  stats: <path d="M9 4L7 20M17 4l-2 16M4.5 9h16M3.5 15h16" />,
  timeline: <><path d="M6 3v18" /><circle cx="6" cy="7" r="2" /><circle cx="6" cy="16" r="2" /><path d="M11 7h9M11 16h7" /></>,
  steps: <path d="M3.5 6.5l1.8 1.8L8.5 5M3.5 12.5l1.8 1.8L8.5 11M3.5 18.5l1.8 1.8L8.5 17M12 7h8.5M12 13h8.5M12 19h8.5" />,
  changemap: <><path d="M7 4.5v7M3.5 8h7M3.5 17h7" /><path d="M14 8h6.5M14 17h6.5" /></>,
  callout: <><path d="M5 4.5h14a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H11l-4 3.5V16.5H5A1.5 1.5 0 0 1 3.5 15V6A1.5 1.5 0 0 1 5 4.5z" /></>,
  mermaid: <><rect x="9" y="3" width="6" height="5" rx="1" /><rect x="3" y="16" width="6" height="5" rx="1" /><rect x="15" y="16" width="6" height="5" rx="1" /><path d="M12 8v4M6 16v-2a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2" /></>,
  // what a flow box is
  service: <path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z" />,
  job: <><circle cx="12" cy="12" r="8" /><path d="M12 7.5V12l3 2" /></>,
  table: <><ellipse cx="12" cy="6" rx="7" ry="3" /><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" /></>,
  screen: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 9.5h18M6 7.3h.01M8.5 7.3h.01" /></>,
  external: <path d="M7 18.5a4.5 4.5 0 0 1-.700-8.9A6 6 0 0 1 18 9.8a4.4 4.4 0 0 1-.600 8.7z" />,
  decision: <><path d="M12 3l9 9-9 9-9-9z" /><path d="M9.5 12h5M12.5 10l2 2-2 2" /></>,
  plain: <rect x="4" y="6" width="16" height="12" rx="3" />,
  // marks and states
  yes: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  no: <path d="M6 6l12 12M18 6L6 18" />,
  partial: <><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" /></>,
  na: <path d="M7 12h10" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  same: <path d="M6 9.5h12M6 14.5h12" />,
  ring: <circle cx="12" cy="12" r="7" />,
  now: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3.2" fill="currentColor" /></>,
  alert: <><path d="M12 4L21.5 20h-19z" /><path d="M12 10v4.5M12 17.2v.3" /></>,
  blocked: <><circle cx="12" cy="12" r="8" /><path d="M6.5 6.5l11 11" /></>,
  // where a part stands
  branch: <><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="8" r="2" /><path d="M6 7v10M18 10c0 4-6 3-12 7" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  pen: <><path d="M4 20l1.2-4.6L16.5 4.1a2 2 0 0 1 2.8 0l.6.6a2 2 0 0 1 0 2.8L8.6 18.8z" /><path d="M14.5 6.1l3.4 3.4" /></>,
  gap: <circle cx="12" cy="12" r="7.5" strokeDasharray="3.2 3.2" />,
  // the card's own buttons
  expand: <path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" />,
  shrink: <path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5" />,
  comment: <path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-4 3.5V17H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" />,
  ask: <path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />,
  source: <path d="M8 7l-5 5 5 5M16 7l5 5-5 5" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  live: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M10 9.5l5 2.5-5 2.5z" fill="currentColor" /></>,
  table2: <><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M3.5 10h17M3.5 14.5h17M10 10v9" /></>,
  // controls
  back: <path d="M14.5 6l-6 6 6 6" />,
  next: <path d="M9.5 6l6 6-6 6" />,
  play: <path d="M8 5.5l11 6.5-11 6.5z" fill="currentColor" />,
  pause: <path d="M9 6v12M15 6v12" />,
  again: <><path d="M19 12a7 7 0 1 1-2.05-4.95" /><path d="M19 5v4h-4" /></>,
  open: <path d="M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4" />,
  finding: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></>,
  note: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5M12 7.8v.4" /></>,
  decided: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8.5 12.5l2.5 2.5 4.5-5" /></>
} as const
export type VbIconName = keyof typeof PATHS

export function VbIcon({ name }: { name: VbIconName }): React.JSX.Element {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">{PATHS[name]}</svg>
}
