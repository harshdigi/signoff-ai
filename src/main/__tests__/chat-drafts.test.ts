import { describe, expect, it } from 'vitest'
import { NEW_CHAT_DRAFT, swapDraft, type ChatDraft } from '../../renderer/src/chat/chat-drafts'

type D = ChatDraft<string, string>
const box = (input: string, images: string[] = [], attached: string[] = []): D => ({ input, images, attached })

describe('chat drafts', () => {
  it('text typed in one session stays with it and does not follow you to another', () => {
    const drafts = new Map<string, D>()
    expect(swapDraft(drafts, 'A', 'B', box('half a thought'))).toEqual(box(''))
    expect(swapDraft(drafts, 'B', 'A', box(''))).toEqual(box('half a thought'))
    expect(drafts.size).toBe(0) // A's draft is back in the box; B had nothing
  })
  it('keeps images and attached files with their session', () => {
    const drafts = new Map<string, D>()
    swapDraft(drafts, 'A', 'B', box('', ['img1'], ['a.rb']))
    expect(swapDraft(drafts, 'B', 'A', box('for B'))).toEqual(box('', ['img1'], ['a.rb']))
    expect(swapDraft(drafts, 'A', 'B', box(''))).toEqual(box('for B'))
  })
  it('an empty box leaves nothing behind, and the new-session box has its own draft', () => {
    const drafts = new Map<string, D>()
    swapDraft(drafts, NEW_CHAT_DRAFT, 'A', box('   '))
    expect(drafts.size).toBe(0)
    swapDraft(drafts, NEW_CHAT_DRAFT, 'A', box('not sent yet'))
    expect(swapDraft(drafts, 'A', NEW_CHAT_DRAFT, box(''))).toEqual(box('not sent yet'))
  })
})
