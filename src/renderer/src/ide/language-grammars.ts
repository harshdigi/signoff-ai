// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import indexText from './vendor/grammars/index.json?raw'
import { fileEndingsOf, LANGUAGE_SERVERS } from '../../../shared/language-servers'

// Colouring for the languages the app offers a language server for but VS Code does not ship (SIGNOFF-63): Kotlin,
// Elixir, Zig, Vue, Svelte, TOML, GraphQL, Scala, Haskell, OCaml and Nix. For everyone: no add-on, no prompt.
// - The grammars and language configurations are kept in vendor/grammars, each from the VS Code extension that is
//   the language's usual home, unchanged, with its licence beside it (scripts/fetch-language-grammars.mjs).
// - vendor/grammars/index.json says what was taken from where. It is the one list: this file, the tests and the
//   third-party notices read it. File endings come from the server registry (shared/language-servers.ts), not from here.
// - Only the small index is loaded with the editor. Each grammar and configuration is its own chunk, read when the
//   editor first needs it: when a file of that language opens (or one that embeds it, such as TOML inside Vue).
// - A grammar that embeds a language the app has no grammar for (Stylus in Vue, say) leaves that part uncoloured.
// - Not taken: what these extensions inject into other languages (GraphQL inside JavaScript strings, code blocks in
//   Markdown). Vue's own injections are kept, for .vue files only.
type GrammarFacts = { embeddedLanguages?: Record<string, string>; tokenTypes?: Record<string, string>; balancedBracketScopes?: string[]; unbalancedBracketScopes?: string[] }
export type ShippedLanguage = GrammarFacts & { id: string; name: string; grammar: string; scopeName: string; configuration: string }
export type ShippedInjection = GrammarFacts & { file: string; scopeName: string; injectTo: string[] }
export type KeptFile = { bytes: number; sha256: string; from?: string; builtFrom?: string }
export type GrammarSource = {
  folder: string; repo: string; commit: string; extension: string; version: string; licence: string; source: string
  languages: ShippedLanguage[]; injections: ShippedInjection[]; files: Record<string, KeptFile>
}
export const GRAMMAR_SOURCES: readonly GrammarSource[] = JSON.parse(indexText) as GrammarSource[]

// Languages in the server registry that get no colouring, each with the reason. Checked by a test, so a language
// added to the registry without a grammar fails until it is coloured or named here.
export const NOT_COLOURED: Readonly<Record<string, string>> = {
  terraform: 'HashiCorp publishes its Terraform grammar under MPL-2.0, which is not one of the licences the app takes grammars under',
  'terraform-vars': 'the same grammar as Terraform (MPL-2.0)'
}

export const shippedLanguageIds = (): string[] => GRAMMAR_SOURCES.flatMap((s) => s.languages.map((l) => l.id))

// Each kept JSON file as a chunk of its own, by its path from here.
const KEPT = import.meta.glob<string>('./vendor/grammars/*/*.json', { query: '?raw', import: 'default' })
export function readKept(folder: string, name: string): Promise<string> {
  const read = KEPT[`./vendor/grammars/${folder}/${name}`]
  if (!read) throw new Error(`the app ships no ${folder}/${name}`)
  return read()
}

// One source as a VS Code extension: the manifest now, the files when they are asked for (vscode-register.ts).
export const APP_PUBLISHER = 'signoff-app'
export type LazyExtension = { manifest: Record<string, unknown>; lazy: Record<string, { bytes: number; read: () => Promise<string> }> }

const facts = (g: GrammarFacts): GrammarFacts => ({
  ...(g.embeddedLanguages ? { embeddedLanguages: g.embeddedLanguages } : {}), ...(g.tokenTypes ? { tokenTypes: g.tokenTypes } : {}),
  ...(g.balancedBracketScopes ? { balancedBracketScopes: g.balancedBracketScopes } : {}), ...(g.unbalancedBracketScopes ? { unbalancedBracketScopes: g.unbalancedBracketScopes } : {})
})

export function grammarExtension(s: GrammarSource): LazyExtension {
  const used = [...new Set([...s.languages.flatMap((l) => [l.grammar, l.configuration]), ...s.injections.map((i) => i.file)])]
  return {
    manifest: {
      name: `grammar-${s.folder}`, publisher: APP_PUBLISHER, version: s.version, engines: { vscode: '*' },
      contributes: {
        languages: s.languages.map((l) => ({ id: l.id, aliases: [l.name], extensions: fileEndingsOf(l.id), configuration: `./${l.configuration}` })),
        grammars: [
          ...s.languages.map((l) => ({ language: l.id, scopeName: l.scopeName, path: `./${l.grammar}`, ...facts(l) })),
          ...s.injections.map((i) => ({ scopeName: i.scopeName, path: `./${i.file}`, injectTo: i.injectTo, ...facts(i) }))
        ]
      }
    },
    lazy: Object.fromEntries(used.map((name) => [name, { bytes: s.files[name].bytes, read: () => readKept(s.folder, name) }]))
  }
}

// The registry's languages the editor does not ship and the app has no grammar for: they still get their id and
// endings, so the server can be offered, and stay one colour.
export function plainLanguages(): { id: string; name: string; extensions: string[] }[] {
  const coloured = new Set(shippedLanguageIds())
  return LANGUAGE_SERVERS.flatMap((l) => [...new Set(Object.values(l.fileEndings ?? {}))].filter((id) => !coloured.has(id)).map((id) => ({ id, name: l.name, extensions: fileEndingsOf(id) })))
}
