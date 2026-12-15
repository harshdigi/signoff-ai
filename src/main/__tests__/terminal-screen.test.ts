// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { blinkWhileFocused, showWhileOnScreen } from '../../renderer/src/components/terminal-screen'
import { IDLE_CLASS, isIdleWindow, markIdleWindow } from '../../renderer/src/components/idle-window'

const page = (hidden: boolean): EventTarget & { hidden: boolean } => Object.assign(new EventTarget(), { hidden })
const setHidden = (p: EventTarget & { hidden: boolean }, hidden: boolean): void => {
  p.hidden = hidden
  p.dispatchEvent(new Event('visibilitychange'))
}

describe('showWhileOnScreen', () => {
  it('shows on mount, hides when the window hides, shows again (writing the fresh start) when it is back, hides on unmount', async () => {
    const calls: string[] = []
    const written: string[] = []
    const p = page(false)
    const screen = { show: async (id: string) => { calls.push(`show ${id}`); return `start${calls.length}` }, hide: (id: string) => { calls.push(`hide ${id}`) } }
    const off = showWhileOnScreen('t1', p, screen, (s) => written.push(s))
    setHidden(p, true)
    setHidden(p, true) // no change: nothing sent
    setHidden(p, false)
    await Promise.resolve()
    off()
    expect(calls).toEqual(['show t1', 'hide t1', 'show t1', 'hide t1'])
    expect(written).toEqual(['start1', 'start3'])
  })

  it('mounted while the window is hidden: nothing until it is back; unmount while hidden sends no hide', () => {
    const calls: string[] = []
    const p = page(true)
    const off = showWhileOnScreen('t1', p, { show: async () => { calls.push('show'); return '' }, hide: () => { calls.push('hide') } }, () => {})
    expect(calls).toEqual([])
    off()
    setHidden(p, false)
    expect(calls).toEqual([])
  })
})

describe('blinkWhileFocused', () => {
  it('blinks only while the terminal has the keyboard', () => {
    const term = { options: { cursorBlink: false } }
    const input = new EventTarget()
    const off = blinkWhileFocused(term, input)
    input.dispatchEvent(new Event('focus'))
    expect(term.options.cursorBlink).toBe(true)
    input.dispatchEvent(new Event('blur'))
    expect(term.options.cursorBlink).toBe(false)
    off()
    input.dispatchEvent(new Event('focus'))
    expect(term.options.cursorBlink).toBe(false)
  })
})

describe('idle window', () => {
  it('is idle when hidden or not focused', () => {
    expect(isIdleWindow({ hidden: false, focused: true })).toBe(false)
    expect(isIdleWindow({ hidden: false, focused: false })).toBe(true)
    expect(isIdleWindow({ hidden: true, focused: true })).toBe(true)
  })

  it('keeps the idle class on the body in step with focus and visibility', () => {
    const classes = new Set<string>()
    let focused = true
    const p = Object.assign(new EventTarget(), {
      hidden: false, hasFocus: () => focused,
      body: { classList: { toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)) } }
    })
    const win = new EventTarget()
    const off = markIdleWindow(p, win)
    expect(classes.has(IDLE_CLASS)).toBe(false)
    win.dispatchEvent(new Event('blur'))
    expect(classes.has(IDLE_CLASS)).toBe(true)
    win.dispatchEvent(new Event('focus'))
    expect(classes.has(IDLE_CLASS)).toBe(false)
    focused = false
    p.hidden = true
    p.dispatchEvent(new Event('visibilitychange'))
    expect(classes.has(IDLE_CLASS)).toBe(true)
    off()
    p.hidden = false
    focused = true
    p.dispatchEvent(new Event('visibilitychange'))
    expect(classes.has(IDLE_CLASS)).toBe(true)
  })
})
