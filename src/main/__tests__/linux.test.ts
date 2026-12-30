// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { chmodSync, mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { rowsIn, searchRows } from '../../renderer/src/ide/settings-sections'
import { tmuxNote } from '../../renderer/src/ide/setup-copy'
import { keyText } from '../../shared/key-text'
import { noKeyStore, passwordStoreFor } from '../key-store'
import { sandboxOff } from '../linux-sandbox'
import { terminalFor } from '../linux-terminal'
import { loadKey } from '../signer'
import { userShell } from '../user-shell'
import { runnable } from './any-system'

describe('on Linux', () => {
  it('shortcuts read as they are pressed there; a Mac keeps its signs', () => {
    expect(['⌘K', '⇧⌘J', 'New session (⌘N)', '⌥Space', '⌘⏎'].map((t) => keyText(t, 'linux'))).toEqual(['Ctrl+K', 'Ctrl+Shift+J', 'New session (Ctrl+Shift+N)', 'Alt+Space', 'Ctrl+⏎'])
    expect(keyText('⇧⌘J', 'darwin')).toBe('⇧⌘J')
  })
  it('the shell is yours; without one, the usual one of the system', () => {
    expect([userShell({ SHELL: '/bin/fish' }, 'linux'), userShell({}, 'linux'), userShell({}, 'darwin')]).toEqual(['/bin/fish', '/bin/bash', '/bin/zsh'])
  })
  it('a desktop Electron does not know is told to use the keyring; the others keep its choice', () => {
    expect(['sway', undefined, 'Hyprland', 'ubuntu:GNOME', 'KDE', 'X-Cinnamon'].map((d) => passwordStoreFor('linux', d))).toEqual(['gnome-libsecret', 'gnome-libsecret', 'gnome-libsecret', null, null, null])
    expect(passwordStoreFor('darwin', undefined)).toBeNull()
  })
  it('without a password store no key file is written, and it says what to install', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'key-')), 'signing-key')
    const k = loadKey(file, { missing: noKeyStore('linux'), available: () => false, encrypt: () => { throw new Error('never') }, decrypt: () => { throw new Error('never') } })
    expect([k.kept, k.problem]).toEqual([false, 'no password store is running; install and unlock GNOME Keyring or KWallet, then restart the app'])
    expect(() => chmodSync(file, 0o600)).toThrow('ENOENT')
  })
  it('a window without its sandbox is asked about: packaged, on Linux, with the switch', () => {
    const has = (n: string): boolean => n === 'no-sandbox'
    expect([sandboxOff('linux', true, has), sandboxOff('linux', true, () => false), sandboxOff('linux', false, has), sandboxOff('darwin', true, has)]).toEqual([true, false, false, false])
  })
  it('Open in Terminal takes the first terminal installed, or says there is none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bin-'))
    expect(terminalFor('/s.command', dir)).toBeNull()
    for (const n of ['xterm', 'gnome-terminal']) { writeFileSync(join(dir, n), ''); runnable(join(dir, n)) }
    expect(terminalFor('/s.command', `/nowhere:${dir}`)).toEqual({ command: 'gnome-terminal', args: ['--', '/s.command'] })
  })
  it('voice typing and Siri are hidden in Settings, also from its search', () => {
    const linux = { developer: false, mac: false }
    expect([rowsIn('general', linux).some((r) => r.id === 'voice'), rowsIn('toolbox', linux).some((r) => r.id === 'voiceCommands'), searchRows('voice', linux)]).toEqual([false, false, []])
  })
  it('Setup says how to install tmux there', () => {
    expect(tmuxNote('linux', false).steps[0]).toContain('sudo apt install tmux')
  })
})
