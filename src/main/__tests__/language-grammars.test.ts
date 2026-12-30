// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename, join } from '../../shared/path'
import { createHash } from 'crypto'
import { existsSync, readdirSync, readFileSync } from 'fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { APP_PUBLISHER, GRAMMAR_SOURCES, grammarExtension, NOT_COLOURED, plainLanguages, readKept, shippedLanguageIds } from '../../renderer/src/ide/language-grammars'
import { EXTRA_FILE_ENDINGS, fileEndingsOf, LANGUAGE_SERVERS, languageServing } from '../../shared/language-servers'

// SIGNOFF-63: colouring for the languages the app offers a language server for and VS Code does not ship.
// The tokenizer here is the editor's own: vscode-textmate with the oniguruma WebAssembly build, as the app bundles them.
const ROOT = join(__dirname, '../../..')
const KEPT = join(ROOT, 'src/renderer/src/ide/vendor/grammars')
const CODINGAME = join(ROOT, 'node_modules/@codingame')
const SAMPLES = join(__dirname, 'fixtures/language-samples')

// What VS Code ships, as the app loads it: the default extensions vscode-extensions.ts imports.
type Contributed = { language?: string; scopeName: string; path: string }
const vscodeGrammars: Contributed[] = [...readFileSync(join(ROOT, 'src/renderer/src/ide/vscode-extensions.ts'), 'utf8').matchAll(/from '@codingame\/(monaco-vscode-[\w-]+-default-extension)'/g)].flatMap(([, pkg]) => {
  const manifest = JSON.parse(readFileSync(join(CODINGAME, pkg, 'resources/package.json'), 'utf8')) as { contributes?: { grammars?: Contributed[] } }
  // The packages keep each file by its name alone, with spaces as underscores.
  return (manifest.contributes?.grammars ?? []).map((g) => ({ ...g, path: join(CODINGAME, pkg, 'resources', basename(g.path).replace(/ /g, '_')) }))
})

type Token = { startIndex: number; endIndex: number; scopes: string[] }
type Grammar = { tokenizeLine(line: string, stack: unknown): { tokens: Token[]; ruleStack: unknown } }
type TextMate = { INITIAL: unknown; parseRawGrammar(text: string, path: string): unknown; Registry: new (o: unknown) => { loadGrammar(scope: string): Promise<Grammar | null> } }
let tm: TextMate
let onigLib: unknown
// asked: every scope a registry was asked to load. known: which grammars it can find (ours, VS Code's, or both).
const registry = (known: 'all' | 'ours', asked: string[] = []): InstanceType<TextMate['Registry']> => new tm.Registry({
  onigLib: Promise.resolve(onigLib),
  loadGrammar: async (scope: string) => {
    asked.push(scope)
    for (const s of GRAMMAR_SOURCES) for (const g of [...s.languages.map((l) => ({ scopeName: l.scopeName, file: l.grammar })), ...s.injections]) {
      if (g.scopeName === scope) return tm.parseRawGrammar(await readKept(s.folder, g.file), `${g.file}.json`)
    }
    const theirs = known === 'all' ? vscodeGrammars.find((g) => g.scopeName === scope) : undefined
    return theirs ? tm.parseRawGrammar(readFileSync(theirs.path, 'utf8'), theirs.path) : null
  },
  getInjections: (scope: string) => GRAMMAR_SOURCES.flatMap((s) => s.injections.filter((i) => i.injectTo.includes(scope)).map((i) => i.scopeName))
})
// Every piece of text with the scopes it got, root scope left out.
async function tokens(scope: string, text: string, known: 'all' | 'ours' = 'all'): Promise<{ text: string; scopes: string[] }[]> {
  const grammar = await registry(known).loadGrammar(scope)
  if (!grammar) throw new Error(`no grammar for ${scope}`)
  let stack = tm.INITIAL
  return text.split('\n').flatMap((line) => {
    const r = grammar.tokenizeLine(line, stack)
    stack = r.ruleStack
    return r.tokens.map((t) => ({ text: line.slice(t.startIndex, t.endIndex), scopes: t.scopes.slice(1) }))
  })
}
const scopeOf = (id: string): string => GRAMMAR_SOURCES.flatMap((s) => s.languages).find((l) => l.id === id)!.scopeName
const sample = (name: string): string => readFileSync(join(SAMPLES, name), 'utf8')
const scopesOn = (all: { text: string; scopes: string[] }[], text: string): string => all.find((t) => t.text === text)?.scopes.join(' ') ?? `no token "${text}"`

beforeAll(async () => {
  const load = async (path: string): Promise<Record<string, unknown>> => ((await import(join(CODINGAME, path))) as { __require: () => Record<string, unknown> }).__require()
  tm = (await load('monaco-vscode-api/external/vscode-textmate/release/main.js')) as unknown as TextMate
  const onig = (await load('monaco-vscode-textmate-service-override/external/vscode-oniguruma/release/main.js')) as { loadWASM(b: ArrayBuffer): Promise<void>; OnigScanner: new (p: string[]) => unknown; OnigString: new (s: string) => unknown }
  const wasm = readFileSync(join(CODINGAME, 'monaco-vscode-textmate-service-override/external/vscode-oniguruma/release/onig.wasm'))
  await onig.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer)
  onigLib = { createOnigScanner: (p: string[]) => new onig.OnigScanner(p), createOnigString: (s: string) => new onig.OnigString(s) }
})

describe('the grammars the app ships', () => {
  it('are the eleven, each from one pinned commit, under a permissive licence, with its licence and notice beside it', () => {
    expect(GRAMMAR_SOURCES.map((s) => [s.folder, s.repo, s.extension, s.version, s.licence])).toEqual([
      ['kotlin', 'fwcd/vscode-kotlin', 'kotlin', '0.2.35', 'MIT'], ['elixir', 'elixir-lsp/vscode-elixir-ls', 'elixir-ls', '0.31.1', 'MIT'],
      ['zig', 'ziglang/vscode-zig', 'vscode-zig', '0.6.11', 'MIT'], ['vue', 'vuejs/language-tools', 'volar', '3.4.4', 'MIT'],
      ['svelte', 'sveltejs/language-tools', 'svelte-vscode', '0.5.0', 'MIT'], ['toml', 'tamasfe/taplo', 'even-better-toml', '0.21.2', 'MIT'],
      ['graphql', 'graphql/graphiql', 'vscode-graphql-syntax', '2.0.0', 'MIT'], ['scala', 'scala/vscode-scala-syntax', 'scala', '0.5.9', 'MIT'],
      ['haskell', 'haskell/vscode-haskell-syntax-highlighting', 'language-haskell', '3.8.0', 'BSD-3-Clause'], ['ocaml', 'ocamllabs/vscode-ocaml-platform', 'ocaml-platform', '2.4.0', 'ISC'],
      ['nix', 'nix-community/vscode-nix-ide', 'nix-ide', '0.5.0', 'MIT']
    ])
    const WORDS: Record<string, RegExp> = {
      MIT: /Permission is hereby granted, free of charge, to any person obtaining a copy/, 'BSD-3-Clause': /Redistribution and use in source and binary forms/,
      ISC: /Permission to use, copy, modify, and\/or distribute this software/, 'Apache-2.0': /Apache License,? Version 2\.0/
    }
    for (const s of GRAMMAR_SOURCES) {
      expect(s.commit, s.folder).toMatch(/^[0-9a-f]{40}$/)
      expect(s.source, s.folder).toBe(`https://github.com/${s.repo}/tree/${s.commit}${s.folder === 'vue' ? '/extensions/vscode' : s.folder === 'svelte' ? '/packages/svelte-vscode' : s.folder === 'toml' ? '/editors/vscode' : s.folder === 'graphql' ? '/packages/vscode-graphql-syntax' : ''}`)
      const licence = readFileSync(join(KEPT, s.folder, 'LICENSE'), 'utf8').replace(/\s+/g, ' ')
      expect(WORDS[s.licence].test(licence), `${s.folder} LICENSE is ${s.licence}`).toBe(true)
      expect(/Mozilla Public License|GENERAL PUBLIC LICENSE/i.test(licence), s.folder).toBe(false)
      expect(readFileSync(join(KEPT, s.folder, 'NOTICE'), 'utf8'), s.folder).toContain(`commit ${s.commit}`)
    }
  })

  it('are on disk exactly as the index says: every file, its size and its hash, and nothing else', () => {
    for (const s of GRAMMAR_SOURCES) {
      expect(readdirSync(join(KEPT, s.folder)).sort(), s.folder).toEqual([...Object.keys(s.files), 'LICENSE', 'NOTICE'].sort())
      for (const [name, f] of Object.entries(s.files)) {
        const bytes = readFileSync(join(KEPT, s.folder, name))
        expect([bytes.length, createHash('sha256').update(bytes).digest('hex')], `${s.folder}/${name}`).toEqual([f.bytes, f.sha256])
      }
    }
    expect(readdirSync(KEPT).sort()).toEqual([...GRAMMAR_SOURCES.map((s) => s.folder), 'index.json'].sort())
  })

  it('each grammar parses as JSON and has the scope name the index gives it; each configuration has comments and brackets', async () => {
    const { parse } = (await import(join(CODINGAME, 'monaco-vscode-api/vscode/src/vs/base/common/json.js'))) as { parse(text: string): Record<string, unknown> } // as the editor reads them: comments allowed
    for (const s of GRAMMAR_SOURCES) {
      for (const g of [...s.languages.map((l) => ({ file: l.grammar, scopeName: l.scopeName })), ...s.injections]) {
        const grammar = JSON.parse(await readKept(s.folder, g.file)) as { scopeName?: string; patterns?: unknown[] }
        expect([grammar.scopeName, Array.isArray(grammar.patterns)], `${s.folder}/${g.file}`).toEqual([g.scopeName, true])
      }
      for (const l of s.languages) {
        const configuration = parse(await readKept(s.folder, l.configuration))
        expect(['comments', 'brackets', 'autoClosingPairs'].filter((k) => !(k in configuration)), `${s.folder}/${l.configuration}`).toEqual([])
      }
    }
  })
})

describe('one registry for ids and file endings', () => {
  it('every shipped language is registered under the id and endings the server registry uses', () => {
    const registered = GRAMMAR_SOURCES.flatMap((s) => (grammarExtension(s).manifest.contributes as { languages: { id: string; aliases: string[]; extensions: string[]; configuration: string }[] }).languages)
    expect(registered.map((l) => [l.id, l.aliases[0], l.extensions.join(' ')])).toEqual([
      ['kotlin', 'Kotlin', '.kt .kts'], ['elixir', 'Elixir', '.ex .exs'], ['zig', 'Zig', '.zig'], ['vue', 'Vue', '.vue'], ['svelte', 'Svelte', '.svelte'], ['toml', 'TOML', '.toml'],
      ['graphql', 'GraphQL', '.graphql .gql'], ['scala', 'Scala', '.scala .sbt .sc'], ['haskell', 'Haskell', '.hs'], ['literate haskell', 'Literate Haskell', '.lhs'],
      ['ocaml', 'OCaml', '.ml'], ['ocaml.interface', 'OCaml Interface', '.mli'], ['nix', 'Nix', '.nix']
    ])
    for (const l of registered) {
      expect(l.extensions, l.id).toEqual(fileEndingsOf(l.id))
      expect(languageServing(l.id), `${l.id} has a language server entry`).toBeDefined()
      for (const ending of l.extensions) expect(EXTRA_FILE_ENDINGS.get(ending.slice(1)), ending).toBe(l.id)
    }
    // The endings are not written a second time: neither the index nor the grammar module holds one.
    expect(JSON.stringify(GRAMMAR_SOURCES)).not.toMatch(/"extensions"|"fileEndings"/)
    expect(readFileSync(join(ROOT, 'src/renderer/src/ide/language-grammars.ts'), 'utf8')).not.toMatch(/'\.(kt|vue|toml|hs|ml|nix)'/)
  })

  // Fails when a language is added to the server registry with neither a VS Code grammar nor one of ours.
  it('every language in the server registry is coloured, by VS Code or by the app, or is named as not coloured with the reason', () => {
    const byVscode = new Set(vscodeGrammars.flatMap((g) => (g.language ? [g.language] : [])))
    const ours = new Set(shippedLanguageIds())
    const ids = LANGUAGE_SERVERS.flatMap((l) => l.languages)
    expect(ids.filter((id) => !byVscode.has(id) && !ours.has(id)).sort()).toEqual(Object.keys(NOT_COLOURED).sort())
    expect(Object.keys(NOT_COLOURED)).toEqual(['terraform', 'terraform-vars'])
    for (const why of Object.values(NOT_COLOURED)) expect(why).toContain('MPL-2.0')
    // Nothing is coloured twice, and what is not coloured still gets its id and endings.
    expect([...ours].filter((id) => byVscode.has(id))).toEqual([])
    expect(plainLanguages()).toEqual([{ id: 'terraform', name: 'Terraform', extensions: ['.tf'] }, { id: 'terraform-vars', name: 'Terraform', extensions: ['.tfvars'] }])
    expect(ids.filter((id) => ours.has(id))).toHaveLength(13)
  })
})

describe('loaded only when asked for', () => {
  it('a source is a small manifest; its files are read one by one, on demand', async () => {
    for (const s of GRAMMAR_SOURCES) {
      const ext = grammarExtension(s)
      expect([ext.manifest.publisher, ext.manifest.name], s.folder).toEqual([APP_PUBLISHER, `grammar-${s.folder}`])
      expect(JSON.stringify(ext.manifest).length, s.folder).toBeLessThan(4000)
      const declared = (ext.manifest.contributes as { languages: { configuration: string }[]; grammars: { path: string }[] })
      expect(Object.keys(ext.lazy).sort(), s.folder).toEqual([...new Set([...declared.languages.map((l) => l.configuration.slice(2)), ...declared.grammars.map((g) => g.path.slice(2))])].sort())
      for (const [name, f] of Object.entries(ext.lazy)) expect(Buffer.byteLength(await f.read()), `${s.folder}/${name}`).toBe(f.bytes)
    }
    // The grammar module names no grammar file: it reads the index and globs the rest as separate chunks.
    const source = readFileSync(join(ROOT, 'src/renderer/src/ide/language-grammars.ts'), 'utf8')
    expect(source.match(/^import .*$/gm)).toEqual(["import indexText from './vendor/grammars/index.json?raw'", "import { fileEndingsOf, LANGUAGE_SERVERS } from '../../../shared/language-servers'"])
    expect(source).toContain("import.meta.glob<string>('./vendor/grammars/*/*.json', { query: '?raw', import: 'default' })")
    expect(() => readKept('kotlin', 'nope.json')).toThrow('the app ships no kotlin/nope.json')
  })

  it('injections stay inside their own language: nothing is injected into Markdown, JavaScript or HTML', () => {
    const own = new Set(GRAMMAR_SOURCES.flatMap((s) => s.languages.map((l) => l.scopeName)))
    const injections = GRAMMAR_SOURCES.flatMap((s) => s.injections)
    expect(injections.map((i) => [i.scopeName, i.injectTo])).toEqual([
      ['vue.directives', ['text.html.vue']], ['vue.interpolations', ['text.html.vue']], ['vue.v-pre.html', ['text.html.vue']],
      ['vue.sfc.script.leading-operator-fix', ['text.html.vue']], ['vue.sfc.style.at-rule-fix', ['text.html.vue']], ['vue.sfc.style.variable.injection', ['text.html.vue']]
    ])
    for (const i of injections) expect(i.injectTo.filter((scope) => !own.has(scope)), i.scopeName).toEqual([])
  })
})

// A grammar that loads but colours nothing is the failure to catch: each sample must come out in several scopes,
// with its comment seen as a comment and its words as keywords, types or strings.
describe('each language is really coloured', () => {
  // expected: a word of the sample and the scopes the tokenizer gives it (the root scope left out).
  const FILES: [id: string, file: string, expected: [text: string, scopes: string][]][] = [
    ['kotlin', 'Cart.kt', [['fun', 'keyword.hard.fun.kotlin'], ['total', 'entity.name.function.declaration.kotlin'], ['Double', 'entity.name.type.kotlin'], ['0.0', 'constant.numeric.decimal.kotlin']]],
    ['elixir', 'cart.ex', [['defmodule', 'meta.module.elixir keyword.control.module.elixir'], ['def', 'meta.function.definition.elixir keyword.control.elixir'], ['100', 'constant.numeric.elixir']]],
    ['zig', 'cart.zig', [['const', 'keyword.default.zig'], ['pub', 'keyword.storage.zig'], ['f64', 'keyword.type.integer.zig'], ['fn', 'storage.type.function.zig']]],
    ['vue', 'Cart.vue', [['script', 'meta.script.html.vue entity.name.tag.script.html.vue'], ['template', 'meta.template.html.vue entity.name.tag.template.html.vue'], ['v-if', 'meta.template.html.vue text.html.derivative meta.tag.html meta.attribute.directive.control.vue keyword.control.conditional.vue']]],
    ['svelte', 'Cart.svelte', [['script', 'meta.script.svelte meta.tag.start.svelte entity.name.tag.svelte'], ['each', 'meta.special.each.svelte meta.special.start.svelte keyword.control.svelte'], ['if', 'meta.special.if.svelte meta.special.start.svelte keyword.control.conditional.svelte']]],
    ['toml', 'shop.toml', [['title', 'meta.entry.toml support.type.property-name.toml'], ['true', 'constant.language.boolean.toml'], ['0.9', 'constant.numeric.float.toml'], ['cart', 'meta.table.toml support.type.property-name.table.toml']]],
    ['graphql', 'schema.graphql', [['type', 'meta.type.interface.graphql keyword.type.graphql'], ['query', 'keyword.operation.graphql'], ['String', 'meta.type.interface.graphql meta.type.object.graphql support.type.builtin.graphql']]],
    ['scala', 'Cart.scala', [['object', 'keyword.declaration.scala'], ['def', 'keyword.declaration.scala'], ['if', 'keyword.control.flow.scala']]],
    ['haskell', 'Cart.hs', [['module', 'meta.declaration.module.haskell keyword.other.module.haskell'], ['where', 'keyword.other.where.haskell'], ['data', 'meta.declaration.data.algebraic.haskell keyword.other.data.haskell']]],
    ['ocaml', 'cart.ml', [['let', 'keyword.ocaml'], ['if', 'keyword.other.ocaml'], ['type', 'keyword.ocaml']]],
    ['ocaml.interface', 'cart.mli', [['val', 'keyword.ocaml'], ['float', 'support.type.ocaml'], ['total', 'entity.name.function.binding.ocaml']]],
    ['nix', 'shop.nix', [['let', 'keyword.other.nix'], ['with', 'keyword.other.nix'], ['import', 'support.function.nix']]]
  ]
  for (const [id, file, expected] of FILES) {
    it(`${id}: ${file}`, async () => {
      const all = await tokens(scopeOf(id), sample(file))
      const scopes = new Set(all.flatMap((t) => t.scopes))
      expect(scopes.size, `${id} comes out in ${scopes.size} scopes`).toBeGreaterThan(8)
      expect(all.some((t) => t.scopes.some((s) => s.startsWith('comment'))), `${id}: its comment is a comment`).toBe(true)
      expect(expected.map(([text]) => [text, scopesOn(all, text)])).toEqual(expected.map(([text, scope]) => [text, scope]))
    })
  }
  it('every shipped language has a sample here', () => {
    expect([...FILES.map(([id]) => id), 'literate haskell'].sort()).toEqual(shippedLanguageIds().sort())
  })

  it('literate haskell: prose stays text, the bird-track lines are Haskell', async () => {
    const all = await tokens(scopeOf('literate haskell'), sample('Cart.lhs'))
    expect(scopesOn(all, 'module')).toContain('keyword.other.module.haskell')
    const prose = all.filter((t) => t.text.includes('literate program') || t.text.includes('tenth'))
    expect([prose.length, prose.flatMap((t) => t.scopes)]).toEqual([2, []])
    expect(scopesOn(all, 'if')).toBe('meta.embedded.haskell source.haskell keyword.control.if.haskell')
  })
})

describe('languages inside languages', () => {
  it('Vue: the script is TypeScript, the style is CSS, and {{ }} and directives in the template are script', async () => {
    const all = await tokens('text.html.vue', sample('Cart.vue'))
    const inside = (text: string): string => scopesOn(all, text)
    expect(inside('computed')).toContain('source.ts')
    expect(all.some((t) => t.text === 'margin' && t.scopes.includes('source.css'))).toBe(true)
    expect(inside(' Totals for a cart. ')).toBe('comment.block.vue')
    // Vue's own injections, kept for .vue files: an interpolation and a directive's value are coloured as code.
    expect(all.filter((t) => t.scopes.includes('source.ts.embedded.html.vue')).map((t) => t.text).join('')).toContain('item.price.toFixed(2)')
    expect(inside('v-for')).toContain('meta.attribute.directive.control.vue keyword.control.loop.vue')
    expect(inside('in')).toContain('source.ts.embedded.html.vue keyword.operator.expression.in.ts')
    expect(inside('v-bind')).toContain('source.css meta.property-list.css meta.property-value.css vue.sfc.style.variable.injection.v-bind')
  })

  it('Svelte: the script is TypeScript, the style is CSS, and {expressions} are script', async () => {
    const all = await tokens('source.svelte', sample('Cart.svelte'))
    expect(scopesOn(all, 'reduce')).toContain('source.ts')
    expect(all.some((t) => t.text === 'margin' && t.scopes.includes('source.css'))).toBe(true)
    expect(all.some((t) => t.text === 'toFixed' && t.scopes.includes('source.ts'))).toBe(true)
  })

  it('the scopes Vue, Svelte and GraphQL ask the editor for are ones it has: html, css, javascript, typescript', () => {
    const have = new Set([...vscodeGrammars.map((g) => g.scopeName), ...GRAMMAR_SOURCES.flatMap((s) => [...s.languages.map((l) => l.scopeName), ...s.injections.map((i) => i.scopeName)])])
    for (const scope of ['text.html.basic', 'text.html.derivative', 'source.css', 'source.css.scss', 'source.css.less', 'source.js', 'source.js.jsx', 'source.ts', 'source.tsx', 'source.json', 'text.pug', 'text.html.markdown', 'text.tex.latex']) expect(have.has(scope), scope).toBe(true)
    // Asked for by a grammar and not there: those parts stay uncoloured (next test).
    for (const scope of ['source.stylus', 'source.sass', 'source.postcss', 'source.json5', 'text.elixir', 'text.html.elixir', 'source.ocaml.ocamldoc']) expect(have.has(scope), scope).toBe(false)
  })

  it('a language the app has no grammar for inside one it has stays plain: nothing throws, the rest is coloured', async () => {
    const stylus = '<template>\n  <p>{{ n }}</p>\n</template>\n<style lang="stylus">\n.cart\n  margin 0\n</style>\n<script lang="ts">\nconst n: number = 1\n</script>\n'
    const all = await tokens('text.html.vue', stylus)
    expect(all.find((t) => t.text.includes('margin 0'))?.scopes.filter((s) => s.startsWith('support') || s.startsWith('keyword'))).toEqual([])
    expect(scopesOn(all, 'const')).toContain('storage.type.ts')
    // With none of VS Code's grammars at all, every sample still tokenizes: an include that finds nothing is skipped.
    for (const [id, file] of [['vue', 'Cart.vue'], ['svelte', 'Cart.svelte'], ['graphql', 'schema.graphql'], ['elixir', 'cart.ex'], ['literate haskell', 'Cart.lhs'], ['ocaml', 'cart.ml']]) {
      const alone = await tokens(scopeOf(id), sample(file), 'ours')
      expect(alone.length, id).toBeGreaterThan(20)
    }
    const asked: string[] = []
    await registry('ours', asked).loadGrammar('source.svelte')
    expect(asked).toContain('source.stylus')
  })
})

describe('what goes with the grammars', () => {
  it('the third-party notices name every source with its licence', () => {
    const notices = readFileSync(join(ROOT, 'THIRD-PARTY-NOTICES.md'), 'utf8')
    for (const s of GRAMMAR_SOURCES) {
      expect(notices, s.folder).toContain(`| ${s.licence} | ${s.source} | src/renderer/src/ide/vendor/grammars/${s.folder} |`)
      expect(existsSync(join(KEPT, s.folder, 'LICENSE')), s.folder).toBe(true)
    }
  })
})
