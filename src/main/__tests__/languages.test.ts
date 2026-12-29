// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { fenceLanguage, fencedLanguage, languageOf, setLanguageRegistry } from '../../renderer/src/ide/languages'

describe('code block languages', () => {
  it('a fence names an editor language (VS Code ids) by id, extension or shell alias; anything else stays uncoloured', () => {
    expect(['ruby', 'rb', 'ts', 'TypeScript', 'bash', 'sql', 'diff', 'tsx', 'text', ''].map(fenceLanguage))
      .toEqual(['ruby', 'ruby', 'typescript', 'typescript', 'shellscript', 'sql', 'diff', 'typescriptreact', null, null])
  })

  it('once the editor services run, their registry answers first; the built-in list covers the time before', () => {
    expect(languageOf('a/b.tsx')).toBe('typescriptreact')
    setLanguageRegistry({ byPath: (p) => (p.endsWith('.toml') ? 'toml' : null), byName: (n) => (n === 'toml' ? 'toml' : null), all: () => [{ id: 'toml', name: 'TOML' }] })
    expect([languageOf('x/Cargo.toml'), languageOf('app/models/order.rb'), fenceLanguage('toml')]).toEqual(['toml', 'ruby', 'toml'])
  })

  it('react-markdown gives a fenced block "language-<fence>"; inline code has no class', () => {
    expect([fencedLanguage('language-ruby'), fencedLanguage(undefined), fencedLanguage('')]).toEqual(['ruby', null, null])
  })

  it('languageOf by file name is unchanged by the move', () => {
    expect(['app/models/order.rb', 'Gemfile', 'x.unknown'].map(languageOf)).toEqual(['ruby', 'ruby', 'plaintext'])
  })
})
