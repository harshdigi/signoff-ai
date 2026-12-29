// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import {
  APP_SERVERS, EXTRA_FILE_ENDINGS, helpBar, knownLanguage, LANGUAGE_SERVERS, languageHelp, languageServing, STATUS_WORDS, unverifiedServers,
  type AllowedProgram, type FoundProgram, type LanguageHelp
} from '../language-servers'
import { chosenLanguage, DEFAULT_FILE_TYPES, fileTypeProblem, fileTypesFrom, fileTypesProblem } from '../file-types'

// SIGNOFF-63: the language servers the app knows, the state of one language, and the editor's bar.
const SHELLS = ['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'env', 'sudo', 'osascript', 'nohup', 'xargs', 'eval', 'exec']
const servers = LANGUAGE_SERVERS.flatMap((l) => l.servers)

describe('the language server registry', () => {
  it('every language has a name, editor language ids and at least one server; every server a command and an install hint', () => {
    for (const l of LANGUAGE_SERVERS) {
      expect([l.id.length > 0, l.name.length > 0, l.languages.length > 0, l.servers.length > 0], l.id).toEqual([true, true, true, true])
      for (const s of l.servers) {
        expect([/^[a-z0-9][a-z0-9-]*$/.test(s.id), s.name.length > 0, /^[\w.-]+$/.test(s.command), Array.isArray(s.args), s.install.length > 0], `${l.id}/${s.id}`).toEqual([true, true, true, true, true])
        for (const h of s.install) expect([h.with.length > 0, h.command.length > 0, h.command.includes('\n')], `${s.id} ${h.with}`).toEqual([true, true, false])
      }
    }
  })

  it('ids are unique, no editor language is served twice, and no command is a shell', () => {
    expect(new Set(LANGUAGE_SERVERS.map((l) => l.id)).size).toBe(LANGUAGE_SERVERS.length)
    expect(new Set(servers.map((s) => s.id)).size).toBe(servers.length)
    const editorIds = LANGUAGE_SERVERS.flatMap((l) => l.languages)
    expect(new Set(editorIds).size).toBe(editorIds.length)
    expect(servers.filter((s) => SHELLS.includes(s.command)).map((s) => s.id)).toEqual([])
    expect(APP_SERVERS.startsWith('@')).toBe(true) // never a valid add-on id
  })

  it('covers the languages asked for, each with its servers in the order the app prefers them', () => {
    const line = (id: string): string[] => knownLanguage(id)!.servers.map((s) => [s.command, ...s.args].join(' '))
    expect(LANGUAGE_SERVERS.map((l) => l.id)).toEqual(['typescript', 'ruby', 'python', 'go', 'rust', 'c', 'java', 'kotlin', 'swift', 'php', 'csharp', 'lua', 'shell', 'yaml', 'json', 'html', 'css', 'markdown', 'terraform', 'dockerfile', 'sql', 'elixir', 'zig', 'vue', 'svelte', 'toml', 'graphql', 'dart', 'scala', 'haskell', 'ocaml', 'nix'])
    expect(line('typescript')).toEqual(['typescript-language-server --stdio', 'vtsls --stdio'])
    expect(line('ruby')).toEqual(['ruby-lsp', 'solargraph stdio'])
    expect(line('python')).toEqual(['pyright-langserver --stdio', 'basedpyright-langserver --stdio', 'pylsp', 'ruff server'])
    expect(['go', 'rust', 'c', 'java', 'kotlin', 'swift', 'lua', 'sql', 'zig', 'scala', 'ocaml', 'nix'].flatMap(line)).toEqual(['gopls', 'rust-analyzer', 'clangd', 'jdtls', 'kotlin-language-server', 'sourcekit-lsp', 'lua-language-server', 'sqls', 'zls', 'metals', 'ocamllsp', 'nil'])
    expect(line('php')).toEqual(['intelephense --stdio', 'phpactor language-server'])
    expect(line('csharp')).toEqual(['csharp-ls', 'OmniSharp -lsp'])
    expect(['shell', 'yaml', 'json', 'html', 'css', 'markdown', 'terraform', 'dockerfile'].flatMap(line)).toEqual(['bash-language-server start', 'yaml-language-server --stdio', 'vscode-json-language-server --stdio', 'vscode-html-language-server --stdio', 'vscode-css-language-server --stdio', 'marksman server', 'terraform-ls serve', 'docker-langserver --stdio'])
    expect(line('elixir')).toEqual(['elixir-ls', 'expert --stdio'])
    expect(['vue', 'svelte', 'toml', 'graphql', 'dart', 'haskell'].flatMap(line)).toEqual(['vue-language-server --stdio', 'svelteserver --stdio', 'taplo lsp stdio', 'graphql-lsp server -m stream', 'dart language-server', 'haskell-language-server-wrapper --lsp'])
    expect(LANGUAGE_SERVERS.some((l) => /tailwind/i.test(l.id + l.name))).toBe(false)
  })

  // The ones whose command or arguments were not checked against the server's own docs: the UI says "may need adjusting".
  it('lists the servers that are not verified', () => {
    expect(unverifiedServers()).toEqual(['omnisharp', 'expert', 'vue-language-server'])
  })

  it('finds the entry for an editor language, and gives ids to the languages the editor does not ship', () => {
    expect([languageServing('typescriptreact')?.id, languageServing('ruby')?.id, languageServing('objective-c')?.id, languageServing('plaintext')]).toEqual(['typescript', 'ruby', 'c', undefined])
    expect([EXTRA_FILE_ENDINGS.get('kt'), EXTRA_FILE_ENDINGS.get('tf'), EXTRA_FILE_ENDINGS.get('tfvars'), EXTRA_FILE_ENDINGS.get('exs'), EXTRA_FILE_ENDINGS.get('rb')]).toEqual(['kotlin', 'terraform', 'terraform-vars', 'elixir', undefined])
    for (const [, id] of EXTRA_FILE_ENDINGS) expect(languageServing(id), id).toBeDefined()
  })
})

const RUBY = knownLanguage('ruby')!
const at = (path: string, sha256 = 'a'.repeat(64)): FoundProgram => ({ path, sha256 })
const allowedAs = (server: string, f: FoundProgram, args: string[] = [], command = server): AllowedProgram => ({ server, command, path: f.path, args, sha256: f.sha256, at: '2026-12-29T00:00:00.000Z' })
const help = (found: Record<string, FoundProgram>, allowed: Record<string, AllowedProgram> = {}, picked?: string, never = false): LanguageHelp =>
  languageHelp(RUBY, (id) => found[id] ?? null, (id) => allowed[id], picked, never)

describe('one language', () => {
  const shim = at('/Users/me/.rbenv/shims/ruby-lsp')
  it('is missing, available, on, changed or never', () => {
    expect(help({})).toMatchObject({ status: 'missing', server: null, installed: [] })
    expect(help({ 'ruby-lsp': shim })).toMatchObject({ status: 'available', server: { id: 'ruby-lsp', path: shim.path, args: [] } })
    expect(help({ 'ruby-lsp': shim }, { 'ruby-lsp': allowedAs('ruby-lsp', shim) }).status).toBe('on')
    // The file, the place or the arguments are not what you allowed: changed.
    expect(help({ 'ruby-lsp': at(shim.path, 'b'.repeat(64)) }, { 'ruby-lsp': allowedAs('ruby-lsp', shim) }).status).toBe('changed')
    expect(help({ 'ruby-lsp': at('/opt/homebrew/bin/ruby-lsp') }, { 'ruby-lsp': allowedAs('ruby-lsp', shim) }).status).toBe('changed')
    expect(help({ 'ruby-lsp': shim }, { 'ruby-lsp': allowedAs('ruby-lsp', shim, ['--debug']) }).status).toBe('changed')
    expect(help({ 'ruby-lsp': shim }, { 'ruby-lsp': allowedAs('ruby-lsp', shim) }, undefined, true).status).toBe('never')
    expect(help({}, {}, undefined, true).status).toBe('never')
  })

  it('uses the first installed server, or the one you picked; an approval of one is not an approval of the other', () => {
    const sg = at('/gems/bin/solargraph')
    expect(help({ solargraph: sg }).server?.id).toBe('solargraph')
    const both = { 'ruby-lsp': shim, solargraph: sg }
    expect([help(both).server?.id, help(both).installed.map((s) => s.id)]).toEqual(['ruby-lsp', ['ruby-lsp', 'solargraph']])
    expect(help(both, { 'ruby-lsp': allowedAs('ruby-lsp', shim) }, 'solargraph')).toMatchObject({ status: 'available', server: { id: 'solargraph', args: ['stdio'] } })
    // A pick that is not installed falls back to the first that is.
    expect(help({ 'ruby-lsp': shim }, {}, 'solargraph').server?.id).toBe('ruby-lsp')
  })

  it('has plain words for each state', () => {
    expect(STATUS_WORDS).toEqual({ on: 'On', available: 'Available: turn on', changed: 'Changed: allow it again', missing: 'Not installed', never: 'Off (never)' })
  })
})

// The bar in the editor: a pure function of the language's state and what you said "Not now" to in this run.
describe('the bar that offers smarter help', () => {
  const shim = at('/Users/me/.rbenv/shims/ruby-lsp')
  const none = new Set<string>()
  it('installed and not allowed: it shows, with the server named', () => {
    expect(helpBar(help({ 'ruby-lsp': shim }), none)).toEqual({
      language: 'ruby', name: 'Ruby', server: 'ruby-lsp', changed: false, never: 'Never for Ruby',
      text: 'Smarter help for Ruby is available (ruby-lsp): go to definition, hover and error marks.'
    })
  })
  it('"Not now": hidden for this run, for that language only', () => {
    expect(helpBar(help({ 'ruby-lsp': shim }), new Set(['ruby']))).toBeNull()
    expect(helpBar(help({ 'ruby-lsp': shim }), new Set(['python']))).not.toBeNull()
  })
  it('"Never": hidden', () => {
    expect(helpBar(help({ 'ruby-lsp': shim }, {}, undefined, true), none)).toBeNull()
  })
  it('allowed: no bar; not installed: no bar; a language the app does not know: no bar', () => {
    expect(helpBar(help({ 'ruby-lsp': shim }, { 'ruby-lsp': allowedAs('ruby-lsp', shim) }), none)).toBeNull()
    expect(helpBar(help({}), none)).toBeNull()
    expect(helpBar(undefined, none)).toBeNull()
  })
  it('the program changed since you allowed it: the bar comes back and says so', () => {
    const bar = helpBar(help({ 'ruby-lsp': at(shim.path, 'b'.repeat(64)) }, { 'ruby-lsp': allowedAs('ruby-lsp', shim) }), none)
    expect(bar).toMatchObject({ changed: true, text: 'ruby-lsp changed since you turned it on, so smarter help for Ruby is off until you allow it again.' })
  })
})

describe('your own file types', () => {
  it('a whole name wins over an ending, the longer ending over the shorter, whatever the case', () => {
    const types = { '.jbuilder': 'ruby', '.spec.ts': 'typescriptreact', '.ts': 'typescript', Brewfile: 'ruby', '.envrc': 'shellscript' }
    expect(['app/views/a.json.jbuilder', 'x/a.spec.ts', 'x/a.ts', 'BREWFILE', 'repo/.envrc', 'a.rb', 'Makefile'].map((p) => chosenLanguage(types, p)))
      .toEqual(['ruby', 'typescriptreact', 'typescript', 'ruby', 'shellscript', null, null])
  })
  it('starts with the three the add-on had, and refuses rows that are not an ending or a name with a language', () => {
    expect(DEFAULT_FILE_TYPES).toEqual({ '.jbuilder': 'ruby', '.axlsx': 'ruby', '.envrc': 'shellscript' })
    expect(fileTypesProblem(DEFAULT_FILE_TYPES)).toBeNull()
    expect([fileTypeProblem('.x', 'ruby'), fileTypeProblem('Brewfile', 'ruby')]).toEqual([null, null])
    expect(fileTypeProblem('a b', 'ruby')).toContain('no spaces or slashes')
    expect(fileTypeProblem('dir/x', 'ruby')).toContain('no spaces or slashes')
    expect(fileTypeProblem('.x', '')).toBe('.x: pick a language')
    expect(fileTypesProblem(['.x'])).toContain('must be a list')
    expect(fileTypesProblem(Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`.e${i}`, 'ruby'])))).toBe('at most 200 file types')
  })
  it('what an add-on kept is taken over row by row; a value that is not a list of rows is not taken at all', () => {
    expect(fileTypesFrom({ '.jbuilder': 'ruby', '.bad one': 'ruby', '.n': 7 })).toEqual({ types: { '.jbuilder': 'ruby' }, dropped: 2 })
    expect([fileTypesFrom('x'), fileTypesFrom(['.a']), fileTypesFrom(null)]).toEqual([null, null, null])
    expect(fileTypesFrom({})).toEqual({ types: {}, dropped: 0 })
  })
})
