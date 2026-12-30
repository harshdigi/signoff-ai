// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { spawnSync } from 'child_process'
import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// SIGNOFF-60: THIRD-PARTY-NOTICES.md is generated (scripts/third-party-notices.mjs) and must match what ships now.
const root = join(__dirname, '../../..')

describe('third-party notices', () => {
  it('are up to date with package.json and the installed packages (npm run notices rewrites them)', () => {
    const r = spawnSync(process.execPath, [join(root, 'scripts/third-party-notices.mjs'), '--check'], { encoding: 'utf8', cwd: root })
    expect([r.status, (r.stdout + r.stderr).trim()]).toEqual([0, 'THIRD-PARTY-NOTICES.md is up to date'])
  })

  it('name every package the app keeps at run time, and the licences that need a notice', () => {
    const notices = readFileSync(join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8')
    const app = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    for (const name of [...Object.keys(app.dependencies), 'electron', 'react', 'elkjs', 'dompurify']) expect(notices).toContain(`| ${name} | `)
    expect(notices).toContain('| EPL-2.0 | 1 |')
    // Build tools are not in the app.
    for (const tool of ['vitest', 'eslint', 'electron-builder', 'typescript']) expect(notices).not.toContain(`| ${tool} | `)
  })
})
