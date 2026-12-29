// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JavaScript: a return type cannot be written here */
// Fetches the TextMate grammars and language configurations the app ships for languages VS Code itself does not
// (SIGNOFF-63), into src/renderer/src/ide/vendor/grammars. Run by hand when a pin below changes:
//   node scripts/fetch-language-grammars.mjs
// - Each language comes from the VS Code extension that is its usual home, at one pinned commit. Files are kept
//   byte for byte, with the repository's own licence file and a NOTICE beside them.
// - Only permissive licences pass (MIT, Apache-2.0, BSD, ISC): the licence text itself is read, and anything else
//   stops the script. Terraform is not here for that reason: HashiCorp's grammar is MPL-2.0.
// - Three files are converted: Svelte and Haskell keep their grammars as YAML and build the JSON when they pack their
//   extensions, so the same conversion is done here (js-yaml). The YAML is kept beside the result. Nothing else is changed.
// - index.json is written last: what was taken from where, and each file's size and hash. The app and the
//   third-party notices read it; the app itself fetches nothing.
import { createHash } from 'crypto'
import { mkdirSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import yaml from 'js-yaml'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(root, 'src/renderer/src/ide/vendor/grammars')

// folder: where it is kept. base: the extension's folder in its repository. files: kept name -> path under base.
// languages: the editor language id (as in src/shared/language-servers.ts) -> its grammar and configuration, by kept name.
// injections: grammars the extension injects into its own language's files. Injections into other languages are not taken.
// licence: the licence file that covers the extension, by its path in the repository.
const SOURCES = [
  { folder: 'kotlin', repo: 'fwcd/vscode-kotlin', commit: '626e20d5c51a4379c4c0ee293aa89e58b5232aec', base: '', licence: 'LICENSE',
    files: { 'kotlin.tmLanguage.json': 'syntaxes/kotlin.tmLanguage.json', 'language-configuration.json': 'language-configuration.json' },
    languages: { kotlin: { grammar: 'kotlin.tmLanguage.json', configuration: 'language-configuration.json' } } },
  { folder: 'elixir', repo: 'elixir-lsp/vscode-elixir-ls', commit: 'e3590494deed42cb38879ee190539d1a4331ae65', base: '', licence: 'LICENSE',
    files: { 'elixir.json': 'syntaxes/elixir.json', 'language-configuration.json': 'elixir-language-configuration.json' },
    languages: { elixir: { grammar: 'elixir.json', configuration: 'language-configuration.json' } } },
  { folder: 'zig', repo: 'ziglang/vscode-zig', commit: '9c7bb7631f3af99331475b633aaf5b70345c6713', base: '', licence: 'LICENSE',
    files: { 'zig.tmLanguage.json': 'syntaxes/zig.tmLanguage.json', 'language-configuration.json': 'language-configuration.json' },
    languages: { zig: { grammar: 'zig.tmLanguage.json', configuration: 'language-configuration.json' } } },
  { folder: 'vue', repo: 'vuejs/language-tools', commit: 'fd3028a7d64a77ff2266037112d99ff26ba0ceed', base: 'extensions/vscode/', licence: 'LICENSE',
    files: {
      'vue.tmLanguage.json': 'syntaxes/vue.tmLanguage.json', 'language-configuration.json': 'languages/vue-language-configuration.json',
      'vue.directives.tmLanguage.json': 'syntaxes/vue.directives.tmLanguage.json', 'vue.interpolations.tmLanguage.json': 'syntaxes/vue.interpolations.tmLanguage.json',
      'vue.v-pre.html.tmLanguage.json': 'syntaxes/vue.v-pre.html.tmLanguage.json', 'vue-sfc-script-leading-operator-fix.json': 'syntaxes/vue-sfc-script-leading-operator-fix.json',
      'vue-sfc-style-at-rule-fix.json': 'syntaxes/vue-sfc-style-at-rule-fix.json', 'vue-sfc-style-variable-injection.json': 'syntaxes/vue-sfc-style-variable-injection.json'
    },
    languages: { vue: { name: 'Vue', grammar: 'vue.tmLanguage.json', configuration: 'language-configuration.json' } },
    // What Vue's extension adds inside a .vue file: directives, {{ }} and v-bind() in styles. Kept to .vue files only.
    injections: ['vue.directives.tmLanguage.json', 'vue.interpolations.tmLanguage.json', 'vue.v-pre.html.tmLanguage.json', 'vue-sfc-script-leading-operator-fix.json', 'vue-sfc-style-at-rule-fix.json', 'vue-sfc-style-variable-injection.json'] },
  { folder: 'svelte', repo: 'sveltejs/language-tools', commit: '679d401cea29996264f7a5d4af3f8418a09f6a02', base: 'packages/svelte-vscode/', licence: 'LICENSE',
    files: { 'svelte.tmLanguage.src.yaml': 'syntaxes/svelte.tmLanguage.src.yaml', 'language-configuration.json': 'language-configuration.json' },
    built: { 'svelte.tmLanguage.json': 'svelte.tmLanguage.src.yaml' },
    languages: { svelte: { grammar: 'svelte.tmLanguage.json', configuration: 'language-configuration.json' } } },
  { folder: 'toml', repo: 'tamasfe/taplo', commit: '08f343be02ce1b20296470396a42f0fa47820449', base: 'editors/vscode/', licence: 'editors/vscode/LICENSE.md',
    files: { 'toml.tmLanguage.json': 'toml.tmLanguage.json', 'language-configuration.json': 'language-configuration.json' },
    languages: { toml: { grammar: 'toml.tmLanguage.json', configuration: 'language-configuration.json' } } },
  { folder: 'graphql', repo: 'graphql/graphiql', commit: '5f5fac72116fb8036647337860a7fee841d385a8', base: 'packages/vscode-graphql-syntax/', licence: 'packages/vscode-graphql-syntax/LICENSE',
    files: { 'graphql.json': 'grammars/graphql.json', 'language-configuration.json': 'language/language-configuration.json' },
    languages: { graphql: { grammar: 'graphql.json', configuration: 'language-configuration.json' } } },
  { folder: 'scala', repo: 'scala/vscode-scala-syntax', commit: '672fa16c64e12b2cc8b98da011411463968de727', base: '', licence: 'LICENSE.md',
    files: { 'Scala.tmLanguage.json': 'syntaxes/Scala.tmLanguage.json', 'language-configuration.json': 'language-configuration.json' },
    languages: { scala: { grammar: 'Scala.tmLanguage.json', configuration: 'language-configuration.json' } } },
  // The repository was JustusAdam/language-haskell; the extension is still published as justusadam.language-haskell.
  { folder: 'haskell', repo: 'haskell/vscode-haskell-syntax-highlighting', commit: 'd83f1791036f8347d5013e984299738149c0a791', base: '', licence: 'LICENSE',
    files: {
      'haskell.YAML-tmLanguage': 'syntaxes/haskell.YAML-tmLanguage', 'language-configuration.json': 'haskell-configuration.json',
      'literateHaskell.YAML-tmLanguage': 'syntaxes/literateHaskell.YAML-tmLanguage', 'literate-haskell-configuration.json': 'literate-haskell-configuration.json'
    },
    built: { 'haskell.json': 'haskell.YAML-tmLanguage', 'literateHaskell.json': 'literateHaskell.YAML-tmLanguage' },
    languages: {
      haskell: { grammar: 'haskell.json', configuration: 'language-configuration.json' },
      'literate haskell': { grammar: 'literateHaskell.json', configuration: 'literate-haskell-configuration.json' }
    } },
  { folder: 'ocaml', repo: 'ocamllabs/vscode-ocaml-platform', commit: 'e197638060343458feef81f01356381a86ad8d35', base: '', licence: 'LICENSE',
    files: { 'ocaml.json': 'syntaxes/ocaml.json', 'ocaml.interface.json': 'syntaxes/ocaml.interface.json', 'language-configuration.json': 'languages/ocaml.json' },
    languages: {
      ocaml: { grammar: 'ocaml.json', configuration: 'language-configuration.json' },
      'ocaml.interface': { grammar: 'ocaml.interface.json', configuration: 'language-configuration.json' }
    } },
  { folder: 'nix', repo: 'nix-community/vscode-nix-ide', commit: 'effbf3494a43250a537834805b305793994b9ca8', base: '', licence: 'LICENSE',
    files: { 'nix.tmLanguage.json': 'dist/nix.tmLanguage.json', 'language-configuration.json': 'language-configuration.json' },
    languages: { nix: { grammar: 'nix.tmLanguage.json', configuration: 'language-configuration.json' } } }
]

// The licence a text is, by the words every copy of it has; null for anything that is not one of the four allowed.
export function permissiveLicence(text) {
  const t = text.replace(/\s+/g, ' ')
  if (/Mozilla Public License|GNU (LESSER |AFFERO )?GENERAL PUBLIC LICENSE/i.test(t)) return null
  if (/Permission is hereby granted, free of charge, to any person obtaining a copy/i.test(t)) return 'MIT'
  if (/Apache License,? Version 2\.0/i.test(t)) return 'Apache-2.0'
  if (/Redistribution and use in source and binary forms/i.test(t)) return /Neither the name/i.test(t) ? 'BSD-3-Clause' : 'BSD-2-Clause'
  if (/Permission to use, copy, modify, and\/?o?r? ?distribute this software/i.test(t)) return 'ISC'
  return null
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
async function get(repo, commit, path) {
  const url = `https://raw.githubusercontent.com/${repo}/${commit}/${path}`
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

async function main() {
  const index = []
  for (const s of SOURCES) {
    const licenceText = (await get(s.repo, s.commit, s.licence)).toString('utf8')
    const licence = permissiveLicence(licenceText)
    if (!licence) throw new Error(`${s.repo}: ${s.licence} is not MIT, Apache-2.0, BSD or ISC; this grammar cannot ship`)
    const manifest = JSON.parse((await get(s.repo, s.commit, `${s.base}package.json`)).toString('utf8'))
    const dir = join(OUT, s.folder)
    mkdirSync(dir, { recursive: true })
    const files = {}
    const kept = {}
    for (const [name, path] of Object.entries(s.files)) {
      kept[name] = await get(s.repo, s.commit, s.base + path)
      writeFileSync(join(dir, name), kept[name])
      files[name] = { from: s.base + path, bytes: kept[name].length, sha256: sha256(kept[name]) }
    }
    for (const [name, from] of Object.entries(s.built ?? {})) {
      kept[name] = Buffer.from(JSON.stringify(yaml.load(kept[from].toString('utf8')), null, 2) + '\n')
      writeFileSync(join(dir, name), kept[name])
      files[name] = { builtFrom: from, bytes: kept[name].length, sha256: sha256(kept[name]) }
    }
    writeFileSync(join(dir, 'LICENSE'), licenceText)
    const source = `https://github.com/${s.repo}/tree/${s.commit}/${s.base}`.replace(/\/$/, '')
    writeFileSync(join(dir, 'NOTICE'), [
      `These files come from ${s.repo} (${manifest.displayName ?? manifest.name} ${manifest.version}), commit ${s.commit}:`,
      source,
      `Licence: ${licence}, see LICENSE (the repository's ${s.licence}).`,
      '',
      ...Object.entries(files).map(([name, f]) => (f.from ? `- ${name}: ${f.from}, unchanged` : `- ${name}: converted from ${f.builtFrom} (YAML to JSON), as the extension's own build does`)),
      ''
    ].join('\n'))
    // What the extension's own manifest says of each grammar goes along as it is: its scope name comes from the file,
    // and which language each embedded scope is (for comments and brackets inside it) from package.json.
    const declared = manifest.contributes?.grammars ?? []
    const facts = (g) => Object.fromEntries(['embeddedLanguages', 'tokenTypes', 'balancedBracketScopes', 'unbalancedBracketScopes'].filter((k) => g?.[k]).map((k) => [k, g[k]]))
    const scopeOf = (name) => JSON.parse(kept[name].toString('utf8')).scopeName
    const languages = Object.entries(s.languages).map(([id, l]) => {
      const upstream = (manifest.contributes?.languages ?? []).find((x) => x.id === id)
      if (!upstream) throw new Error(`${s.repo}: its package.json declares no language ${id}`)
      return { id, name: l.name ?? upstream.aliases?.[0] ?? id, grammar: l.grammar, scopeName: scopeOf(l.grammar), configuration: l.configuration, ...facts(declared.find((g) => g.language === id)) }
    })
    const own = languages.map((l) => l.scopeName)
    const injections = (s.injections ?? []).map((file) => {
      const scopeName = scopeOf(file)
      const upstream = declared.find((g) => g.scopeName === scopeName)
      const injectTo = (upstream?.injectTo ?? []).filter((scope) => own.includes(scope))
      if (!injectTo.length) throw new Error(`${s.repo}: ${file} does not inject into ${own.join(', ')}`)
      return { file, scopeName, injectTo, ...facts(upstream) }
    })
    index.push({ folder: s.folder, repo: s.repo, commit: s.commit, extension: manifest.name, version: manifest.version, licence, source, languages, injections, files })
    console.log(`${s.folder}: ${s.repo}@${s.commit.slice(0, 8)} ${manifest.name} ${manifest.version} ${licence}, ${Object.keys(files).length} files`)
  }
  writeFileSync(join(OUT, 'index.json'), JSON.stringify(index, null, 2) + '\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
