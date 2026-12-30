// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readdirSync, readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// SIGNOFF-60: the packaged app's hardening, read from the build config (the build itself is not run here).
const root = join(__dirname, '../../..')
const builder = readFileSync(join(root, 'electron-builder.yml'), 'utf8')
const fuse = (name: string): string | undefined => new RegExp(`^  ${name}: (true|false)\\b`, 'm').exec(builder)?.[1]

describe('packaged build hardening', () => {
  it('the fuses: no NODE_OPTIONS, no --inspect, code only from the integrity-checked archive', () => {
    expect({
      enableNodeOptionsEnvironmentVariable: fuse('enableNodeOptionsEnvironmentVariable'),
      enableNodeCliInspectArguments: fuse('enableNodeCliInspectArguments'),
      onlyLoadAppFromAsar: fuse('onlyLoadAppFromAsar'),
      enableEmbeddedAsarIntegrityValidation: fuse('enableEmbeddedAsarIntegrityValidation')
    }).toEqual({ enableNodeOptionsEnvironmentVariable: 'false', enableNodeCliInspectArguments: 'false', onlyLoadAppFromAsar: 'true', enableEmbeddedAsarIntegrityValidation: 'true' })
  })

  // SIGNOFF-61 (finding H7): the app's binary is not a general Node any more. The fuse is off, and nothing the app
  // ships or writes runs it with ELECTRON_RUN_AS_NODE: the signoff command is a client of the running app.
  it('RunAsNode is off, and no launcher, hook or source file asks for it', () => {
    expect(fuse('runAsNode')).toBe('false')
    const shipped = ['resources/decision-protocol/bin/signoff', 'resources/decision-protocol/bin/decide', 'resources/decision-protocol/hooks/hooks.json', 'resources/node-if-any.sh']
    const main = readdirSync(join(root, 'src/main')).filter((f) => f.endsWith('.ts')).map((f) => `src/main/${f}`)
    // not-node.ts is the one place that names it: it ends the app when an old launcher still sets it.
    const asking = [...shipped, ...main, 'src/cli/decide.ts'].filter((f) => f !== 'src/main/not-node.ts' && /ELECTRON_RUN_AS_NODE=|ELECTRON_RUN_AS_NODE: /.test(readFileSync(join(root, f), 'utf8')))
    expect(asking).toEqual([])
    for (const launcher of shipped.slice(0, 2)) expect(readFileSync(join(root, launcher), 'utf8')).toContain('exec "$(dirname "$0")/signoff-cli" "$@"')
  })

  it('the signoff client ships beside its launchers, outside the archive, as one binary for both CPUs', () => {
    expect(builder).toMatch(/^asarUnpack:\n {2}- resources\/\*\*$/m)
    expect(/x64ArchFiles: '([^']+)'/.exec(builder)?.[1]).toContain('resources/decision-protocol/bin/signoff-cli')
  })

  it('the session host ships outside the archive, as one binary for both CPUs, and the Linux packages get their own', () => {
    expect(/x64ArchFiles: '([^']+)'/.exec(builder)?.[1]).toContain('resources/host/signoff-host')
    expect(readFileSync(join(root, 'scripts/after-pack.cjs'), 'utf8')).toContain("['signoff-host', 'resources/host/signoff-host']")
  })

  it('the entitlements are exactly the three the app needs', () => {
    const plist = readFileSync(join(root, 'build/entitlements.mac.plist'), 'utf8').replace(/<!--[\s\S]*?-->/g, '')
    const keys = [...plist.matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map((m) => m[1])
    expect(keys).toEqual(['com.apple.security.cs.allow-jit', 'com.apple.security.cs.disable-library-validation', 'com.apple.security.device.audio-input'])
  })
})
