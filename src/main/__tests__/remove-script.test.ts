// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync, spawnSync } from 'child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { dataFolderName } from '../../shared/system-paths'
import { dirname, join } from '../../shared/path'
import { writeShim } from '../funes-hub'
import { disableIntegration, enableIntegration } from '../integration'
import { folderFor } from './any-system'

// firebase/site/remove.sh, in a made-up home folder. The app's own code sets the home up, so the two stay in step.
// Every command that would reach this computer's real settings is a stand-in that only notes it was called.
const SCRIPT = join(__dirname, '../../../firebase/site/remove.sh')
const write = (file: string, text: string): void => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text) }

function aMac(): { home: string; data: string; app: string; hooked: { settings: string; zshrc: string }; run: (answer: string, ...options: string[]) => { code: number | null; out: string }; called: () => string } {
  const home = folderFor('home-'), data = join(home, 'Library/Application Support', dataFolderName('darwin')), app = join(home, 'Applications/Signoff AI.app'), bin = join(home, 'stand-ins')
  write(join(app, 'Contents/MacOS/Signoff AI'), '')
  write(join(data, 'board.db'), 'conversations')
  write(join(home, '.signoff/host/s1'), '')
  write(join(home, 'Library/Preferences/io.github.harshdigi.signoffai.plist'), '')
  write(join(home, 'code/shop/Claude Docs/README.md'), 'mine')
  write(join(home, '.claude/projects/shop/a.jsonl'), 'mine')
  write(join(home, '.claude/settings.json'), JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'my-own-hook' }] }] } }))
  write(join(home, '.zshrc'), 'export EDITOR=vim\n')
  const state = join(data, 'terminal-integration.json'), resources = join(app, 'Contents/Resources')
  enableIntegration(home, state, { client: join(resources, 'signoff-cli'), resources, db: join(data, 'board.db'), shell: '/bin/zsh', host: { program: join(resources, 'signoff-host'), dir: join(home, '.signoff/host') } })
  writeFileSync(join(home, '.zshrc'), `${readFileSync(join(home, '.zshrc'), 'utf8')}alias ll='ls -l'\n`)
  writeShim(join(data, 'funes-mcp'), join(data, 'funes.sock'), ['/opt/my tools/funes', 'mcp'])
  write(join(home, '.claude.json'), JSON.stringify({ mcpServers: { funes: { command: join(data, 'funes-mcp') } } }))
  for (const name of ['claude', 'tmux', 'osascript', 'defaults', 'tccutil', 'security']) {
    write(join(bin, name), `#!/bin/sh\nprintf '%s' "${name}" >> "${home}/called"; for a in "$@"; do printf ' [%s]' "$a" >> "${home}/called"; done; echo >> "${home}/called"\n`)
    chmodSync(join(bin, name), 0o755)
  }
  // As macOS does it: an app's permissions can only be reset while the app is there.
  write(join(bin, 'tccutil'), `#!/bin/sh\n[ -d "${app}" ] || exit 70\necho "tccutil $*" >> "${home}/called"\n`)
  const read = (f: string): string => readFileSync(join(home, f), 'utf8')
  return {
    home, data, app, hooked: { settings: read('.claude/settings.json'), zshrc: read('.zshrc') },
    run: (answer, ...options) => {
      write(join(home, 'answer'), `${answer}\n`)
      // As curl does it: the script arrives on the standard input.
      const r = spawnSync('/bin/bash', ['-s', '--', ...options], { input: readFileSync(SCRIPT), encoding: 'utf8', env: { HOME: home, PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, SIGNOFF_APP: app, SIGNOFF_ANSWER_FROM: join(home, 'answer') } })
      return { code: r.status, out: r.stdout + r.stderr }
    },
    called: () => (existsSync(join(home, 'called')) ? read('called') : '')
  }
}

describe.skipIf(process.platform !== 'darwin')('the remove script', () => {
  it('shows what it will remove, and changes nothing until you type remove', () => {
    const mac = aMac()
    const r = mac.run('yes')
    expect([r.code, r.out.includes(mac.app), r.out.includes(mac.data), r.out.includes('nothing was removed')]).toEqual([1, true, true, true])
    expect([existsSync(mac.app), existsSync(mac.data), readFileSync(join(mac.home, '.claude/settings.json'), 'utf8'), readFileSync(join(mac.home, '.zshrc'), 'utf8'), mac.called()]).toEqual([true, true, mac.hooked.settings, mac.hooked.zshrc, ''])
  })

  it('removes the app and its folder, undoes its changes for Claude Code, and leaves the rest', () => {
    const mac = aMac()
    const r = mac.run('remove')
    expect(r.out).toContain('Signoff AI is removed.')
    expect(r.code).toBe(0)
    for (const gone of [mac.app, mac.data, join(mac.home, '.signoff'), join(mac.home, 'Library/Preferences/io.github.harshdigi.signoffai.plist'), join(mac.home, '.local/bin/signoff'), join(mac.home, '.local/bin/decide')]) expect(existsSync(gone), gone).toBe(false)
    expect(JSON.parse(readFileSync(join(mac.home, '.claude/settings.json'), 'utf8'))).toEqual({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'my-own-hook' }] }] } })
    expect(readFileSync(join(mac.home, '.zshrc'), 'utf8')).toMatch(/^export EDITOR=vim\n+alias ll='ls -l'\n$/)
    expect([existsSync(join(mac.home, 'code/shop/Claude Docs/README.md')), existsSync(join(mac.home, '.claude/projects/shop/a.jsonl'))]).toEqual([true, true])
    expect(mac.called()).toContain('claude [mcp] [add] [--scope] [user] [funes] [--] [/opt/my tools/funes] [mcp]\n')
    expect(mac.called()).toContain('tccutil reset All io.github.harshdigi.signoffai\n')
    expect(r.out).not.toContain('could not be reset')
    expect(mac.called()).toContain('security [delete-generic-password] [-s] [signoff-ai Safe Storage]\n')
    expect(mac.run('remove').out).toContain('Signoff AI is not on this Mac')
  })

  it('--keep-data keeps the folder and its key, and undoes the same as Settings does', () => {
    const mac = aMac(), same = aMac()
    expect(mac.run('remove', '--keep-data').code).toBe(0)
    expect([existsSync(mac.app), readFileSync(join(mac.data, 'board.db'), 'utf8'), mac.called().includes('security')]).toEqual([false, 'conversations', false])
    disableIntegration(same.home, join(same.data, 'terminal-integration.json'), { resources: '', shell: '/bin/zsh', host: null })
    expect(readFileSync(join(mac.home, '.claude/settings.json'), 'utf8')).toBe(readFileSync(join(same.home, '.claude/settings.json'), 'utf8'))
  })

  it('deletes nothing when a change for Claude Code cannot be undone', () => {
    const mac = aMac()
    writeFileSync(join(mac.home, 'stand-ins/claude'), '#!/bin/sh\nexit 1\n')
    const r = mac.run('remove')
    expect([r.code, r.out.includes('could not be set back. Nothing was deleted.'), existsSync(mac.app), existsSync(join(mac.data, 'board.db'))]).toEqual([1, true, true, true])
  })

  it('says so when the permissions could not be reset', () => {
    const mac = aMac()
    writeFileSync(join(mac.home, 'stand-ins/tccutil'), '#!/bin/sh\nexit 70\n')
    const r = mac.run('remove')
    expect([r.code, r.out.includes('Its permissions could not be reset.'), existsSync(mac.app)]).toEqual([0, true, false])
  })

  it('leaves a shell block without its end alone, and refuses an unknown option', () => {
    const mac = aMac()
    const cut = readFileSync(join(mac.home, '.zshrc'), 'utf8').replace('# <<< Signoff AI <<<\n', '')
    writeFileSync(join(mac.home, '.zshrc'), cut)
    expect(mac.run('remove', '--everything').out).toContain('unknown option')
    expect(existsSync(mac.app)).toBe(true)
    expect(mac.run('remove').out).toContain('has no end')
    expect(readFileSync(join(mac.home, '.zshrc'), 'utf8')).toBe(cut)
  })

  it('is one a shell can read', () => expect(() => execFileSync('/bin/bash', ['-n', SCRIPT])).not.toThrow())
})
