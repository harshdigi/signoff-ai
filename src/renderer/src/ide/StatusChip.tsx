// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { Icon } from './icons'
import { CHIP_ICON, type StatusChip as Chip } from './session-list'

// The one status chip: an icon and a word, so status never rests on colour alone (styles: ide.css .status-chip).
// - chip: its look and word, from a registry in session-list.ts (statusChip for sessions, toolChip for tools).
// - count: what waits on you, shown inside a Needs you chip.
// - Named for screen readers even where the word is folded away on a narrow row.
// - Its icon comes from the same registry (CHIP_ICON).

export function StatusChip({ chip, count = 0 }: { chip: Chip; count?: number }): React.JSX.Element {
  const counted = chip.kind === 'needs-you' && count > 0
  return (
    <span className={'status-chip ' + chip.kind} role="img" aria-label={counted ? `${chip.word}: ${count}` : chip.word} title={chip.word}>
      <Icon name={CHIP_ICON[chip.kind]} /><span className="status-word">{chip.word}</span>{counted && <span className="status-n">{count}</span>}
    </span>
  )
}
