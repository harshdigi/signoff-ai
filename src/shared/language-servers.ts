// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Language servers the app knows how to run (SIGNOFF-63). Pure data, and the rules the window and main share.
// - The app ships no server and installs none: each command must already be on this Mac.
// - Nothing here runs anything. Main finds the programs (main/language-servers.ts) and starts one only after you
//   allowed that exact program in a macOS dialog.
// - servers: in the order the app prefers them when more than one is installed.
// - unverified: the command or its arguments were not checked against the server's own docs; the UI says so.
// - fileEndings: only for a language the editor does not ship, so its files still get that language id. This is the
//   one list of those endings: the colouring the app ships for them (renderer/ide/language-grammars.ts) reads it too.

export type InstallHint = { with: string; command: string }
export type KnownServer = { id: string; name: string; command: string; args: string[]; install: InstallHint[]; unverified?: true }
export type KnownLanguage = { id: string; name: string; languages: string[]; servers: KnownServer[]; fileEndings?: Record<string, string> }

const npm = (pkg: string): InstallHint => ({ with: 'npm', command: `npm install -g ${pkg}` })
const brew = (pkg: string): InstallHint => ({ with: 'Homebrew', command: `brew install ${pkg}` })
const gem = (pkg: string): InstallHint => ({ with: 'gem', command: `gem install ${pkg}` })
const pip = (pkg: string): InstallHint => ({ with: 'pip', command: `pip install ${pkg}` })
const goInstall = (pkg: string): InstallHint => ({ with: 'go', command: `go install ${pkg}@latest` })
const cargo = (pkg: string): InstallHint => ({ with: 'cargo', command: `cargo install ${pkg}` })
const XCODE: InstallHint = { with: 'Xcode', command: 'xcode-select --install' }
const LANGSERVERS_EXTRACTED = [npm('vscode-langservers-extracted')]

export const LANGUAGE_SERVERS: readonly KnownLanguage[] = [
  {
    id: 'typescript', name: 'TypeScript and JavaScript', languages: ['typescript', 'typescriptreact', 'javascript', 'javascriptreact'],
    servers: [
      { id: 'typescript-language-server', name: 'typescript-language-server', command: 'typescript-language-server', args: ['--stdio'], install: [npm('typescript-language-server typescript')] },
      { id: 'vtsls', name: 'vtsls', command: 'vtsls', args: ['--stdio'], install: [npm('@vtsls/language-server')] }
    ]
  },
  {
    id: 'ruby', name: 'Ruby', languages: ['ruby'],
    servers: [
      { id: 'ruby-lsp', name: 'ruby-lsp', command: 'ruby-lsp', args: [], install: [gem('ruby-lsp')] },
      { id: 'solargraph', name: 'Solargraph', command: 'solargraph', args: ['stdio'], install: [gem('solargraph')] }
    ]
  },
  {
    id: 'python', name: 'Python', languages: ['python'],
    servers: [
      { id: 'pyright', name: 'Pyright', command: 'pyright-langserver', args: ['--stdio'], install: [npm('pyright'), pip('pyright')] },
      { id: 'basedpyright', name: 'basedpyright', command: 'basedpyright-langserver', args: ['--stdio'], install: [pip('basedpyright')] },
      { id: 'pylsp', name: 'python-lsp-server', command: 'pylsp', args: [], install: [pip('python-lsp-server')] },
      { id: 'ruff', name: 'Ruff', command: 'ruff', args: ['server'], install: [pip('ruff'), brew('ruff')] }
    ]
  },
  { id: 'go', name: 'Go', languages: ['go'], servers: [{ id: 'gopls', name: 'gopls', command: 'gopls', args: [], install: [goInstall('golang.org/x/tools/gopls'), brew('gopls')] }] },
  { id: 'rust', name: 'Rust', languages: ['rust'], servers: [{ id: 'rust-analyzer', name: 'rust-analyzer', command: 'rust-analyzer', args: [], install: [{ with: 'rustup', command: 'rustup component add rust-analyzer' }, brew('rust-analyzer')] }] },
  { id: 'c', name: 'C, C++ and Objective-C', languages: ['c', 'cpp', 'objective-c', 'objective-cpp'], servers: [{ id: 'clangd', name: 'clangd', command: 'clangd', args: [], install: [XCODE, brew('llvm')] }] },
  { id: 'java', name: 'Java', languages: ['java'], servers: [{ id: 'jdtls', name: 'Eclipse JDT language server', command: 'jdtls', args: [], install: [brew('jdtls')] }] },
  { id: 'kotlin', name: 'Kotlin', languages: ['kotlin'], fileEndings: { '.kt': 'kotlin', '.kts': 'kotlin' }, servers: [{ id: 'kotlin-language-server', name: 'kotlin-language-server', command: 'kotlin-language-server', args: [], install: [brew('kotlin-language-server')] }] },
  { id: 'swift', name: 'Swift', languages: ['swift'], servers: [{ id: 'sourcekit-lsp', name: 'SourceKit-LSP', command: 'sourcekit-lsp', args: [], install: [XCODE] }] },
  {
    id: 'php', name: 'PHP', languages: ['php'],
    servers: [
      { id: 'intelephense', name: 'Intelephense', command: 'intelephense', args: ['--stdio'], install: [npm('intelephense')] },
      { id: 'phpactor', name: 'Phpactor', command: 'phpactor', args: ['language-server'], install: [brew('phpactor')] }
    ]
  },
  {
    id: 'csharp', name: 'C#', languages: ['csharp'],
    servers: [
      { id: 'csharp-ls', name: 'csharp-ls', command: 'csharp-ls', args: [], install: [{ with: 'dotnet', command: 'dotnet tool install --global csharp-ls' }] },
      { id: 'omnisharp', name: 'OmniSharp', command: 'OmniSharp', args: ['-lsp'], install: [brew('omnisharp/omnisharp-roslyn/omnisharp-mono')], unverified: true }
    ]
  },
  { id: 'lua', name: 'Lua', languages: ['lua'], servers: [{ id: 'lua-language-server', name: 'lua-language-server', command: 'lua-language-server', args: [], install: [brew('lua-language-server')] }] },
  { id: 'shell', name: 'Bash and shell scripts', languages: ['shellscript'], servers: [{ id: 'bash-language-server', name: 'bash-language-server', command: 'bash-language-server', args: ['start'], install: [npm('bash-language-server'), brew('bash-language-server')] }] },
  { id: 'yaml', name: 'YAML', languages: ['yaml'], servers: [{ id: 'yaml-language-server', name: 'yaml-language-server', command: 'yaml-language-server', args: ['--stdio'], install: [npm('yaml-language-server'), brew('yaml-language-server')] }] },
  { id: 'json', name: 'JSON', languages: ['json', 'jsonc'], servers: [{ id: 'vscode-json-language-server', name: 'vscode-json-language-server', command: 'vscode-json-language-server', args: ['--stdio'], install: LANGSERVERS_EXTRACTED }] },
  { id: 'html', name: 'HTML', languages: ['html'], servers: [{ id: 'vscode-html-language-server', name: 'vscode-html-language-server', command: 'vscode-html-language-server', args: ['--stdio'], install: LANGSERVERS_EXTRACTED }] },
  { id: 'css', name: 'CSS, SCSS and Less', languages: ['css', 'scss', 'less'], servers: [{ id: 'vscode-css-language-server', name: 'vscode-css-language-server', command: 'vscode-css-language-server', args: ['--stdio'], install: LANGSERVERS_EXTRACTED }] },
  { id: 'markdown', name: 'Markdown', languages: ['markdown'], servers: [{ id: 'marksman', name: 'Marksman', command: 'marksman', args: ['server'], install: [brew('marksman')] }] },
  { id: 'terraform', name: 'Terraform', languages: ['terraform', 'terraform-vars'], fileEndings: { '.tf': 'terraform', '.tfvars': 'terraform-vars' }, servers: [{ id: 'terraform-ls', name: 'terraform-ls', command: 'terraform-ls', args: ['serve'], install: [brew('hashicorp/tap/terraform-ls')] }] },
  { id: 'dockerfile', name: 'Dockerfile', languages: ['dockerfile'], servers: [{ id: 'docker-langserver', name: 'dockerfile-language-server', command: 'docker-langserver', args: ['--stdio'], install: [npm('dockerfile-language-server-nodejs')] }] },
  { id: 'sql', name: 'SQL', languages: ['sql'], servers: [{ id: 'sqls', name: 'sqls', command: 'sqls', args: [], install: [goInstall('github.com/sqls-server/sqls'), brew('sqls')] }] },
  {
    id: 'elixir', name: 'Elixir', languages: ['elixir'], fileEndings: { '.ex': 'elixir', '.exs': 'elixir' },
    servers: [
      { id: 'elixir-ls', name: 'ElixirLS', command: 'elixir-ls', args: [], install: [brew('elixir-ls')] },
      { id: 'expert', name: 'Expert', command: 'expert', args: ['--stdio'], install: [{ with: 'download', command: 'https://github.com/elixir-lang/expert/releases' }], unverified: true }
    ]
  },
  { id: 'zig', name: 'Zig', languages: ['zig'], fileEndings: { '.zig': 'zig' }, servers: [{ id: 'zls', name: 'ZLS', command: 'zls', args: [], install: [brew('zls')] }] },
  { id: 'vue', name: 'Vue', languages: ['vue'], fileEndings: { '.vue': 'vue' }, servers: [{ id: 'vue-language-server', name: 'Vue language server', command: 'vue-language-server', args: ['--stdio'], install: [npm('@vue/language-server')], unverified: true }] },
  { id: 'svelte', name: 'Svelte', languages: ['svelte'], fileEndings: { '.svelte': 'svelte' }, servers: [{ id: 'svelteserver', name: 'Svelte language server', command: 'svelteserver', args: ['--stdio'], install: [npm('svelte-language-server')] }] },
  { id: 'toml', name: 'TOML', languages: ['toml'], fileEndings: { '.toml': 'toml' }, servers: [{ id: 'taplo', name: 'Taplo', command: 'taplo', args: ['lsp', 'stdio'], install: [brew('taplo'), cargo('taplo-cli --features lsp')] }] },
  { id: 'graphql', name: 'GraphQL', languages: ['graphql'], fileEndings: { '.graphql': 'graphql', '.gql': 'graphql' }, servers: [{ id: 'graphql-lsp', name: 'GraphQL language service', command: 'graphql-lsp', args: ['server', '-m', 'stream'], install: [npm('graphql-language-service-cli')] }] },
  { id: 'dart', name: 'Dart', languages: ['dart'], servers: [{ id: 'dart', name: 'Dart analysis server', command: 'dart', args: ['language-server'], install: [brew('dart-lang/dart/dart')] }] },
  { id: 'scala', name: 'Scala', languages: ['scala'], fileEndings: { '.scala': 'scala', '.sbt': 'scala', '.sc': 'scala' }, servers: [{ id: 'metals', name: 'Metals', command: 'metals', args: [], install: [{ with: 'Coursier', command: 'cs install metals' }, brew('metals')] }] },
  { id: 'haskell', name: 'Haskell', languages: ['haskell', 'literate haskell'], fileEndings: { '.hs': 'haskell', '.lhs': 'literate haskell' }, servers: [{ id: 'haskell-language-server', name: 'Haskell language server', command: 'haskell-language-server-wrapper', args: ['--lsp'], install: [{ with: 'GHCup', command: 'ghcup install hls' }, brew('haskell-language-server')] }] },
  { id: 'ocaml', name: 'OCaml', languages: ['ocaml', 'ocaml.interface'], fileEndings: { '.ml': 'ocaml', '.mli': 'ocaml.interface' }, servers: [{ id: 'ocamllsp', name: 'OCaml LSP', command: 'ocamllsp', args: [], install: [{ with: 'opam', command: 'opam install ocaml-lsp-server' }] }] },
  { id: 'nix', name: 'Nix', languages: ['nix'], fileEndings: { '.nix': 'nix' }, servers: [{ id: 'nil', name: 'nil', command: 'nil', args: [], install: [{ with: 'Nix', command: 'nix profile install nixpkgs#nil' }] }] }
]

// Who a language server belongs to in the host's keys (main/lsp-host.ts): the app itself. Never an add-on's id
// (an id is a slug, and a slug cannot start with "@").
export const APP_SERVERS = '@app'

export const knownLanguage = (id: string): KnownLanguage | undefined => LANGUAGE_SERVERS.find((l) => l.id === id)
// The entry that serves an editor language id ("typescriptreact" is TypeScript and JavaScript).
export const languageServing = (editorLanguage: string): KnownLanguage | undefined => LANGUAGE_SERVERS.find((l) => l.languages.includes(editorLanguage))
export const unverifiedServers = (): string[] => LANGUAGE_SERVERS.flatMap((l) => l.servers.filter((s) => s.unverified).map((s) => s.id))
export const programLineOf = (s: Pick<KnownServer, 'command' | 'args'>): string => [s.command, ...s.args].join(' ')

// The file endings (with the dot) the registry gives an editor language id; none for a language the editor ships.
export const fileEndingsOf = (editorLanguage: string): string[] =>
  LANGUAGE_SERVERS.flatMap((l) => Object.entries(l.fileEndings ?? {}).filter(([, id]) => id === editorLanguage).map(([ending]) => ending))

// File endings of the languages the editor does not ship: ending without the dot -> editor language id.
export const EXTRA_FILE_ENDINGS: ReadonlyMap<string, string> = new Map(
  LANGUAGE_SERVERS.flatMap((l) => Object.entries(l.fileEndings ?? {}).map(([ending, id]) => [ending.slice(1), id] as [string, string]))
)

// ---- what main tells the window ---------------------------------------------------------------------------------
// - on: a server is installed and you allowed exactly that program;
// - available: installed, not allowed yet;
// - changed: you allowed it, and the program (its path, arguments or file) is not that one any more;
// - missing: none of its servers is installed;
// - never: you said never for this language (undo in Settings → Languages).
export type LanguageStatus = 'on' | 'available' | 'changed' | 'missing' | 'never'
export type InstalledServer = { id: string; name: string; command: string; args: string[]; path: string; sha256: string; unverified: boolean }
export type LanguageHelp = {
  id: string
  name: string
  languages: string[]
  status: LanguageStatus
  server: InstalledServer | null   // the one that runs, or would: your pick, else the first installed
  installed: InstalledServer[]
}
export type LanguagesState = { languages: LanguageHelp[]; checkedAt: string }

// Where the program is now, with the hash of that file; null when it is not installed.
export type FoundProgram = { path: string; sha256: string }
export type AllowedProgram = { server: string; command: string; path: string; args: string[]; sha256: string; at: string }

const sameArgs = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

// One language's state. found: by server id. allowed: by server id, only approvals the app signed.
export function languageHelp(l: KnownLanguage, found: (serverId: string) => FoundProgram | null, allowed: (serverId: string) => AllowedProgram | undefined, picked: string | undefined, never: boolean): LanguageHelp {
  const installed = l.servers.flatMap((s): InstalledServer[] => {
    const f = found(s.id)
    return f ? [{ id: s.id, name: s.name, command: s.command, args: [...s.args], path: f.path, sha256: f.sha256, unverified: s.unverified === true }] : []
  })
  const server = installed.find((s) => s.id === picked) ?? installed[0] ?? null
  const approval = server ? allowed(server.id) : undefined
  const exact = !!server && !!approval && approval.command === server.command && approval.path === server.path && approval.sha256 === server.sha256 && sameArgs(approval.args, server.args)
  const status: LanguageStatus = never ? 'never' : !server ? 'missing' : !approval ? 'available' : exact ? 'on' : 'changed'
  return { id: l.id, name: l.name, languages: [...l.languages], status, server, installed }
}

// ---- the bar in the editor --------------------------------------------------------------------------------------
// Shown once per language, only when its server is installed and waits for you (or changed since you allowed it).
// notNow: the languages you answered "Not now" for in this run of the app.
export type HelpBar = { language: string; name: string; server: string; changed: boolean; text: string; never: string }

export function helpBar(help: LanguageHelp | undefined, notNow: ReadonlySet<string>): HelpBar | null {
  if (!help?.server || notNow.has(help.id)) return null
  if (help.status !== 'available' && help.status !== 'changed') return null
  const changed = help.status === 'changed'
  return {
    language: help.id, name: help.name, server: help.server.name, changed,
    text: changed
      ? `${help.server.name} changed since you turned it on, so smarter help for ${help.name} is off until you allow it again.`
      : `Smarter help for ${help.name} is available (${help.server.name}): go to definition, hover and error marks.`,
    never: `Never for ${help.name}`
  }
}

// The words of one row in Settings → Languages.
export const STATUS_WORDS: Record<LanguageStatus, string> = {
  on: 'On', available: 'Available: turn on', changed: 'Changed: allow it again', missing: 'Not installed', never: 'Off (never)'
}
