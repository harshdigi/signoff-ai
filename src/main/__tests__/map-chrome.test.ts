// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { clampSideWidth, isTextField, latestReply, mapKeyAction, messageWithContext, SIDE_MIN } from '../../renderer/src/ide/map-chrome'

// SIGNOFF-51: the Map β tab's chat bar, sidebar and keys.
describe('messageWithContext', () => {
  it('says the picked node once, before the text', () => {
    expect(messageWithContext('why is this slow?', 'OtpService (app/services/otp_service.rb:12)'))
      .toBe('About OtpService (app/services/otp_service.rb:12): why is this slow?')
  })
  it('sends the text alone, trimmed, when nothing is picked or the chip was removed', () => {
    expect(messageWithContext('  hello\n', null)).toBe('hello')
  })
  it('keeps new lines inside the text', () => {
    expect(messageWithContext('a\nb', 'table orders')).toBe('About table orders: a\nb')
  })
})

describe('clampSideWidth', () => {
  it('keeps a width between the minimum and half the tab', () => {
    expect(clampSideWidth(400, 1200)).toBe(400)
  })
  it('never goes under the minimum', () => {
    expect(clampSideWidth(100, 1200)).toBe(SIDE_MIN)
  })
  it('never goes over half the tab', () => {
    expect(clampSideWidth(900, 1200)).toBe(600)
  })
  it('lets the minimum win on a tab narrower than twice it', () => {
    expect(clampSideWidth(400, 500)).toBe(SIDE_MIN)
  })
  it('rounds to whole pixels', () => {
    expect(clampSideWidth(1000, 1001)).toBe(501)
  })
})

describe('latestReply', () => {
  const assistant = (...blocks: { type: string; text?: string; id?: string; name?: string }[]): Record<string, unknown> => ({ type: 'assistant', message: { content: blocks } })
  it('is the last text Claude wrote', () => {
    const events = [
      { type: 'prompt', text: 'first' }, assistant({ type: 'text', text: 'one' }), { type: 'result', duration_ms: 10 },
      { type: 'prompt', text: 'second' }, assistant({ type: 'text', text: 'two' }), assistant({ type: 'tool_use', id: 't1', name: 'Read' })
    ]
    expect(latestReply(events)).toBe('two')
  })
  it('skips a helper agent’s text (folded into its tool row in the chat)', () => {
    const events = [assistant({ type: 'text', text: 'mine' }), { ...assistant({ type: 'text', text: 'helper' }), parent_tool_use_id: 'x' }]
    expect(latestReply(events)).toBe('mine')
  })
  it('is null when Claude has not written anything yet', () => {
    expect(latestReply([{ type: 'prompt', text: 'hi' }])).toBeNull()
    expect(latestReply([])).toBeNull()
  })
})

describe('mapKeyAction', () => {
  const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean }> = {}): { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean } =>
    ({ key: k, metaKey: false, ctrlKey: false, altKey: false, ...mods })
  it('maps the map keys', () => {
    expect(['f', 'F', 'Escape', '+', '=', '-', '[', ']', '/'].map((k) => mapKeyAction(key(k), false)))
      .toEqual(['fit', 'fit', 'deselect', 'zoom-in', 'zoom-in', 'zoom-out', 'level-out', 'level-in', 'focus-chat'])
  })
  it('leaves typing in a field alone', () => {
    expect(mapKeyAction(key('f'), true)).toBeNull()
    expect(mapKeyAction(key('Escape'), true)).toBeNull()
  })
  it('leaves the app’s ⌘, Ctrl and ⌥ shortcuts alone', () => {
    expect([key('f', { metaKey: true }), key('[', { ctrlKey: true }), key('/', { altKey: true })].map((e) => mapKeyAction(e, false))).toEqual([null, null, null])
  })
  it('ignores other keys', () => {
    expect(mapKeyAction(key('a'), false)).toBeNull()
  })
})

describe('isTextField', () => {
  it('is true for inputs, text areas, selects and editable text', () => {
    const el = (tagName: string, isContentEditable = false): EventTarget => ({ tagName, isContentEditable }) as unknown as EventTarget
    expect([el('INPUT'), el('TEXTAREA'), el('SELECT'), el('DIV', true), el('DIV'), null].map(isTextField)).toEqual([true, true, true, true, false, false])
  })
})
