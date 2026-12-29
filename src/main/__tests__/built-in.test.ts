// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { AddonHost } from '../addon-host'
import { memoryApprovals } from '../addon-approvals'
import { listAddons } from '../addon-check'
import { memoryState } from '../addon-state'
import { NOW_BUILT_IN, nowBuiltIn, SHIPPED_ADDONS, shippedHash } from '../first-party-addons'
import { folderHash } from '../addon-manifest'
import { runGit } from '../git-run'
import { adoptFileTypes, DEFAULTS, getSettings, saveSettings } from '../settings'
import { openStore } from '../store'
import { tempAddonsDir, testSeal, writeAddon } from './addon-fixtures'
import { parseIconTheme } from '../../renderer/src/addons/icon-theme'
import { AddonRegistry, fileIconView } from '../../renderer/src/addons/registry'
import { waitingAddons, waitingLine } from '../../renderer/src/addons/waiting'
import { GIT_LANGUAGES } from '../../renderer/src/ide/git-languages'
import { languageOf, setFileTypes } from '../../renderer/src/ide/languages'
import { languageExtension } from '../../renderer/src/ide/vscode-contrib'

// SIGNOFF-63: what used to be three add-ons is part of the app: file icons, the git grammars with your file type
// choices, and language servers (language-servers.test.ts). The add-ons themselves are listed as built in.
let dirs: string[] = []
afterEach(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); dirs = [] })
const temp = (): string => { const d = mkdtempSync(join(tmpdir(), 'built-in-')); dirs.push(d); return d }

describe('an add-on whose work is now in the app', () => {
  // A stand-in for a shipped add-on: the host is told its content hash, as SHIPPED_ADDONS tells it the real ones.
  const rig = async (): Promise<{ dir: string; h: AddonHost; asked: string[]; confirm: () => Promise<{ ok: boolean; trust: boolean }> }> => {
    const dir = tempAddonsDir()
    dirs.push(dirname(dir))
    writeAddon(dir, 'seti-icons', 'export function activate(s) { s.fileIcons.useBuiltinTheme("seti") }')
    writeAddon(dir, 'mine', 'export function activate() {}')
    const asked: string[] = []
    const shipped = { 'seti-icons': [folderHash(join(dir, 'seti-icons'))], 'vscode-languages': ['0'.repeat(64)] }
    const h = new AddonHost(dir, { state: memoryState(), approvals: memoryApprovals(), seal: testSeal(), safeMode: async () => false, onChanged: () => {}, shipped })
    await h.init()
    return { dir, h, asked, confirm: async () => { asked.push('dialog'); return { ok: true, trust: false } } }
  }
  const status = async (h: AddonHost): Promise<(string | null)[][]> => (await h.list()).addons.map((a) => [a.id, a.status, a.reason])

  it('the shipped version is listed as built in: not loaded, never waiting, never asked about', async () => {
    const { h, asked, confirm } = await rig()
    const s = await h.list()
    expect(await status(h)).toEqual([['mine', 'needs-approval', 'needs approval: not allowed yet'], ['seti-icons', 'built-in', 'Now built into Signoff AI']])
    const seti = s.addons[1]
    expect([seti.entryUrl, seti.frameUrl, seti.granted, seti.adds]).toEqual([null, null, [], []])
    // The quiet notice counts what waits for your OK: not the built-in one.
    expect([waitingAddons(s).map((a) => a.id), waitingLine(s)]).toEqual([['mine'], '1 add-on is waiting for your OK'])
    await expect(h.review('seti-icons', confirm)).rejects.toThrow('seti-icons is now built into Signoff AI: there is nothing to allow. You can remove it.')
    await expect(h.running('seti-icons')).rejects.toThrow('add-on seti-icons is built-in')
    await expect(h.data('seti-icons')).rejects.toThrow('add-on seti-icons is not loaded')
    expect(asked).toEqual([])
    expect(h.lines()).toEqual(['mine  v1.0.0  needs-approval (not allowed yet)', 'seti-icons  v1.0.0  built-in (Now built into Signoff AI; not loaded)'])
  })

  it('a changed copy, or your own add-on that only reuses the id, is an add-on like any other', async () => {
    const { dir, h, confirm } = await rig()
    writeFileSync(join(dir, 'seti-icons', 'main.js'), 'export function activate() { /* my own icons */ }')
    writeAddon(dir, 'vscode-languages', 'export function activate() {}') // the id, not the shipped content
    expect(await status(h)).toEqual([
      ['mine', 'needs-approval', 'needs approval: not allowed yet'], ['seti-icons', 'needs-approval', 'needs approval: not allowed yet'],
      ['vscode-languages', 'needs-approval', 'needs approval: not allowed yet']
    ])
    expect(waitingLine(await h.list())).toBe('3 add-ons are waiting for your OK')
    await h.review('seti-icons', confirm)
    expect((await status(h))[1]).toEqual(['seti-icons', 'ready', null])
    await expect(h.removeBuiltIn('seti-icons')).rejects.toThrow('seti-icons is not one of the add-ons built into Signoff AI, so the app does not remove it')
    await expect(h.removeBuiltIn('mine')).rejects.toThrow('mine is not one of the add-ons built into Signoff AI')
    expect(existsSync(join(dir, 'seti-icons', 'main.js'))).toBe(true)
  })

  it('Finder\'s own files do not make a shipped copy "changed"; any other extra file does', async () => {
    const { dir, h } = await rig()
    writeFileSync(join(dir, 'seti-icons', '.DS_Store'), 'finder')
    expect((await status(h))[1][1]).toBe('built-in')
    writeFileSync(join(dir, 'seti-icons', 'extra.js'), 'export const x = 1')
    expect((await status(h))[1][1]).toBe('needs-approval')
  })

  it('Remove deletes only that add-on\'s folder, through the host, and says so in Activity', async () => {
    const { dir, h } = await rig()
    writeFileSync(join(dirname(dir), 'outside.txt'), 'keep me')
    await runGit(dir, ['add', '-A'])
    await runGit(dir, ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-q', '-m', 'snapshot: seti-icons 1.0.0'])
    await h.removeBuiltIn('seti-icons')
    expect([existsSync(join(dir, 'seti-icons')), existsSync(join(dir, 'mine', 'main.js')), existsSync(join(dirname(dir), 'outside.txt'))]).toEqual([false, true, true])
    expect((await h.list()).addons.map((a) => a.id)).toEqual(['mine'])
    expect((await h.list()).activity.map((e) => [e.id, e.what, e.detail])).toEqual([['seti-icons', 'removed', 'now built into Signoff AI']])
    expect((await runGit(dir, ['log', '-1', '--format=%s'])).trim()).toBe('remove: seti-icons (now built into Signoff AI)')
    expect((await runGit(dir, ['status', '--porcelain', '--', 'seti-icons'])).trim()).toBe('')
    await expect(h.removeBuiltIn('seti-icons')).rejects.toThrow('no add-on seti-icons')
    await expect(h.removeBuiltIn('../outside.txt')).rejects.toThrow('no add-on ../outside.txt')
  })

  it('a link in the add-ons folder is not followed', async () => {
    const { dir, h } = await rig()
    const elsewhere = join(dirname(dir), 'elsewhere')
    mkdirSync(elsewhere)
    writeAddon(elsewhere, 'vscode-languages', 'export function activate() {}')
    symlinkSync(join(elsewhere, 'vscode-languages'), join(dir, 'vscode-languages'))
    await expect(h.removeBuiltIn('vscode-languages')).rejects.toThrow('vscode-languages is a link, not a folder: remove it yourself')
    expect(existsSync(join(elsewhere, 'vscode-languages', 'main.js'))).toBe(true)
  })

  it('knows the three shipped add-ons by id and content hash, and nothing else', () => {
    expect(Object.keys(SHIPPED_ADDONS).sort()).toEqual(['language-servers', 'seti-icons', 'vscode-languages'])
    for (const hashes of Object.values(SHIPPED_ADDONS)) for (const h of hashes) expect(h).toMatch(/^[0-9a-f]{64}$/)
    const dir = temp()
    writeAddon(dir, 'seti-icons', 'x')
    expect([nowBuiltIn('seti-icons', join(dir, 'seti-icons'), SHIPPED_ADDONS), nowBuiltIn('hello', join(dir, 'seti-icons'), { 'seti-icons': [shippedHash(join(dir, 'seti-icons'))] })]).toEqual([false, false])
    expect(NOW_BUILT_IN).toBe('Now built into Signoff AI')
    // signoff addon list with no app to ask says the same.
    expect(listAddons(dir, memoryState().read(), {}, '', () => true)).toEqual(['seti-icons  v1.0.0  built-in (Now built into Signoff AI; not loaded)'])
  })
})

describe('file icons that ship in the app', () => {
  const seti = (): ReturnType<typeof parseIconTheme> => parseIconTheme(
    JSON.parse(readFileSync(join(__dirname, '../../../node_modules/@codingame/monaco-vscode-theme-seti-default-extension/resources/vs-seti-icon-theme.json'), 'utf8')) as unknown,
    (p) => (p === './seti.woff' ? 'app://seti.woff' : null), () => 'signoff-icons-app-seti')
  const opts = { dark: true, languageOf }

  // No add-on, no frame, no developer tools: the registry has no add-on entry at all, and the icons are there.
  it('show with no add-on at all, in every list that asks: files by name, ending and language', () => {
    const registry = new AddonRegistry()
    expect(fileIconView(registry, 'app/models/user.rb', false, opts)).toBeNull() // before the setting is read: each list's plain mark
    registry.setAppIconTheme(seti())
    expect([registry.list('iconThemes'), registry.list('fileIcons')]).toEqual([[], []])
    for (const p of ['app/models/user.rb', 'src/main.ts', 'package.json', 'README.md', '.gitignore', 'Gemfile', 'no-extension']) expect(fileIconView(registry, p, false, opts), p).toMatchObject({ kind: 'glyph', font: 'signoff-icons-app-seti' })
    expect(fileIconView(registry, 'src', true, opts)).toBeNull() // Seti has no folder icons
  })

  it('an add-on\'s icon theme still wins while it is loaded; "none" in Settings shows no icons', () => {
    const registry = new AddonRegistry()
    registry.setAppIconTheme(seti())
    const mine = parseIconTheme({ iconDefinitions: { rb: { iconPath: './ruby.svg' } }, fileExtensions: { rb: 'rb' } }, (p) => `signoff-addon://mine/${p.replace('./', '')}`, (id) => id)
    const added = registry.add('iconThemes', { addon: 'mine', theme: mine })
    expect(fileIconView(registry, 'a.rb', false, opts)).toEqual({ kind: 'img', url: 'signoff-addon://mine/ruby.svg' })
    added.dispose()
    expect(fileIconView(registry, 'a.rb', false, opts)).toMatchObject({ kind: 'glyph' })
    let drawn = 0
    registry.subscribe(() => { drawn++ })
    registry.setAppIconTheme(null)
    expect([fileIconView(registry, 'a.rb', false, opts), drawn]).toEqual([null, 1])
  })

  it('are read from the app bundle only: no call to the main process, no add-on, no developer switch', () => {
    const source = readFileSync(join(__dirname, '../../renderer/src/ide/builtin-icons.ts'), 'utf8')
    expect(/window\.api|developer|signoff-addon|fetch\(/.test(source)).toBe(false)
    expect(source).toContain("@codingame/monaco-vscode-theme-seti-default-extension/resources/vs-seti-icon-theme.json?raw")
  })
})

describe('git grammars and file types in the app', () => {
  it('git commit, git rebase and ignore files each bring a grammar and a language configuration', () => {
    expect(GIT_LANGUAGES.map((l) => [l.id, l.textmate?.scopeName, l.filenames, l.extensions])).toEqual([
      ['git-commit', 'text.git-commit', ['COMMIT_EDITMSG', 'MERGE_MSG'], []],
      ['git-rebase', 'text.git-rebase', ['git-rebase-todo'], []],
      ['ignore', 'source.ignore', [], ['.gitignore_global', '.gitignore', '.git-blame-ignore-revs']]
    ])
    for (const l of GIT_LANGUAGES) {
      const ext = languageExtension(`app-${l.id}`, l)!
      expect(Object.keys(ext.files).sort()).toEqual(['grammar.json', 'language-configuration.json'])
      expect((JSON.parse(ext.files['grammar.json']) as { scopeName: string }).scopeName).toBe(l.textmate!.scopeName)
    }
  })

  it('your file types are asked first; languages the editor does not ship still get their id', () => {
    try {
      setFileTypes({ '.jbuilder': 'ruby', Brewfile: 'ruby', '.rb': 'crystal' })
      expect(['app/views/x.json.jbuilder', 'Brewfile', 'a.rb', 'a.ts'].map(languageOf)).toEqual(['ruby', 'ruby', 'crystal', 'typescript'])
    } finally {
      setFileTypes({})
    }
    expect(['a.rb', 'x.json.jbuilder', 'Main.kt', 'main.tf', 'prod.tfvars', 'mix.exs', 'App.vue', 'flake.nix'].map(languageOf)).toEqual(['ruby', 'plaintext', 'kotlin', 'terraform', 'terraform-vars', 'elixir', 'vue', 'nix'])
  })
})

describe('the new settings', () => {
  const db = (): ReturnType<typeof openStore> => openStore(join(temp(), 'board.db'))
  it('file icons are on (Seti) unless you turn them off; file types start with the add-on\'s three', () => {
    const s = db()
    expect([DEFAULTS.fileIcons, DEFAULTS.fileTypes, DEFAULTS.languageServersOff, DEFAULTS.languageServerChoice]).toEqual(['seti', { '.jbuilder': 'ruby', '.axlsx': 'ruby', '.envrc': 'shellscript' }, [], {}])
    expect(saveSettings(s, { fileIcons: 'none' }).fileIcons).toBe('none')
    expect(() => saveSettings(s, { fileIcons: 'material' as never })).toThrow('bad file icons material')
    expect(saveSettings(s, { fileTypes: { '.kt': 'kotlin', Brewfile: 'ruby' } }).fileTypes).toEqual({ '.kt': 'kotlin', Brewfile: 'ruby' })
    expect(() => saveSettings(s, { fileTypes: { 'a/b': 'ruby' } })).toThrow('file types: a file type is an ending')
    expect(() => saveSettings(s, { languageServersOff: ['klingon'] })).toThrow('languages switched off must be languages the app knows')
    expect(() => saveSettings(s, { languageServerChoice: { ruby: 'gopls' } })).toThrow('a language server choice must name a server of that language')
    expect(saveSettings(s, { languageServersOff: ['ruby'], languageServerChoice: { ruby: 'solargraph' } })).toMatchObject({ languageServersOff: ['ruby'], languageServerChoice: { ruby: 'solargraph' } })
  })

  it('the file type choices the vscode-languages add-on kept are taken over once', () => {
    const s = db()
    expect(adoptFileTypes(s, { '.jbuilder': 'ruby', '.prawn': 'ruby', 'bad key': 'x' })).toBe('file types: took over 2 choice(s) from the vscode-languages add-on, left out 1 that were not well formed')
    expect(getSettings(s).fileTypes).toEqual({ '.jbuilder': 'ruby', '.prawn': 'ruby' })
    // Once: your own rows are never replaced afterwards.
    saveSettings(s, { fileTypes: { '.x': 'ruby' } })
    expect([adoptFileTypes(s, { '.prawn': 'ruby' }), getSettings(s).fileTypes]).toEqual([null, { '.x': 'ruby' }])
  })

  it('nothing kept by the add-on: the defaults stay; a value that cannot be read: the defaults stay and it is said', () => {
    const none = db()
    expect([adoptFileTypes(none, undefined), getSettings(none).fileTypes]).toEqual([null, DEFAULTS.fileTypes])
    const broken = db()
    expect(adoptFileTypes(broken, 'not rows')).toBe('file types: the choices kept by the vscode-languages add-on could not be read, so the defaults are used; add yours in Settings → Languages')
    expect(getSettings(broken).fileTypes).toEqual(DEFAULTS.fileTypes)
  })
})
