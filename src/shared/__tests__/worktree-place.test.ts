// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { isAppWorktree, mainRootOf, worktreeLabel, worktreePlace } from '../worktree-place'

describe('where the app puts worktrees', () => {
  it('next to the main checkout, in worktrees/<repo>/<branch slug>', () => {
    expect(worktreePlace('/Users/me/Documents/Project/shop_service', 'ABC-1-x')).toBe('/Users/me/Documents/Project/worktrees/shop_service/ABC-1-x')
    expect(worktreePlace('/Users/me/Code/decision-ide/', 'feature/SIGNOFF-58')).toBe('/Users/me/Code/worktrees/decision-ide/feature-SIGNOFF-58')
  })

  it('knows the old and the new place, and nothing else', () => {
    expect(isAppWorktree('/r/api/.claude/worktrees/KA-1')).toBe(true)
    expect(isAppWorktree('/r/api/.claude/worktrees/KA-1/sub')).toBe(true)
    expect(isAppWorktree('/Users/me/Code/worktrees/decision-ide/SIGNOFF-58')).toBe(true)
    expect(isAppWorktree('/Users/me/Code/worktrees/decision-ide/SIGNOFF-58/')).toBe(true)
    expect(isAppWorktree('/Users/me/Code/decision-ide')).toBe(false)
    expect(isAppWorktree('/Users/me/worktrees-notes/x')).toBe(false)
    expect(isAppWorktree('/Users/me/worktrees-notes/x/y')).toBe(false)
    expect(isAppWorktree('/Users/me/Code/worktrees/decision-ide')).toBe(false)
    expect(isAppWorktree('/Users/me/Code/worktrees/decision-ide/SIGNOFF-58/src')).toBe(false)
    expect(isAppWorktree('/Users/me/my-worktrees/a/b')).toBe(false)
  })

  it('reads the main checkout back from either place; any other folder has none', () => {
    expect(mainRootOf(worktreePlace('/Users/me/Code/shop_service', 'ABC-12/cards-api'))).toBe('/Users/me/Code/shop_service')
    expect(mainRootOf('/Users/me/Code/worktrees/shop_service/ABC-12-cards-api/')).toBe('/Users/me/Code/shop_service')
    expect(mainRootOf('/r/api/.claude/worktrees/KA-1')).toBe('/r/api')
    expect(mainRootOf('/Users/me/Code/shop_service')).toBeNull()
    expect(mainRootOf('/Users/me/Code/worktrees/shop_service')).toBeNull()
  })

  it('labels a worktree "<repo> ⎇ worktree"', () => {
    expect(worktreeLabel('/r/api-service/.claude/worktrees/KA-1')).toBe('api-service ⎇ worktree')
    expect(worktreeLabel('/Users/me/Code/worktrees/decision-ide/SIGNOFF-58')).toBe('decision-ide ⎇ worktree')
    expect(worktreeLabel('/Users/me/Code/decision-ide')).toBeNull()
  })
})
