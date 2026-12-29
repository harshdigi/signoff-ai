// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

type Ev = { stopPropagation: () => void }
type KeyEv = Ev & { key: string; target: unknown; currentTarget: unknown; preventDefault: () => void }
export type Press = { role: 'button'; tabIndex: 0; onClick: (e: Ev) => void; onKeyDown: (e: KeyEv) => void }

// Makes a clickable row work from the keyboard too: Tab reaches it, Enter or Space presses it.
// - Spread on the element in place of onClick: <div {...press(() => open(id))}>
// - Keys pressed on a button inside the row are that button's own.
// - Menu rows do not use it: Menu.tsx gives them arrow keys.
export const press = (run: (e: Ev) => void): Press => ({
  role: 'button', tabIndex: 0, onClick: run,
  onKeyDown: (e) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    run(e)
  }
})
