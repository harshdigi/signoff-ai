// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { closeQuestion, DirtyFiles, diskVerdict, mayClose, saveVerdict } from '../../renderer/src/ide/buffer-state'

describe('an edited file', () => {
  it('a change on disk: same text nothing, our text adopted, clean reloads, dirty asks', () => {
    expect(diskVerdict('a', 'a', 'a', false)).toBe('same')
    expect(diskVerdict('b', 'a', 'b', true)).toBe('adopt')
    expect(diskVerdict('b', 'a', 'a', false)).toBe('reload')
    expect(diskVerdict('b', 'a', 'mine', true)).toBe('conflict')
  })

  it('save writes only over the text it last read', () => {
    expect([saveVerdict('a', 'a'), saveVerdict('b', 'a')]).toEqual(['write', 'conflict'])
  })

  it('closing asks only with unsaved changes, and honours the answer', () => {
    const asked: string[] = []
    const ask = (answer: boolean) => (q: string): boolean => { asked.push(q); return answer }
    expect([mayClose(false, 'a.rb', ask(false)), mayClose(true, 'a.rb', ask(false)), mayClose(true, 'a.rb', ask(true))]).toEqual([true, false, true])
    expect(asked).toEqual([closeQuestion('a.rb'), closeQuestion('a.rb')])
    expect(closeQuestion('a.rb')).toBe('a.rb has unsaved changes. Close it and lose them?')
  })

  it('the dirty list tells listeners only on a real change', () => {
    const d = new DirtyFiles()
    let calls = 0
    d.subscribe(() => calls++)
    d.set('k', true)
    d.set('k', true)
    d.set('k', false)
    expect([calls, d.has('k'), d.getVersion()]).toEqual([2, false, 2])
  })
})
