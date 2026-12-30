// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { readFileSync } from 'fs'
import { createRequire } from 'module'
import { expect, it } from 'vitest'

const { directHooks } = createRequire(import.meta.url)('../../../scripts/after-pack.cjs') as { directHooks: (f: unknown) => { hooks: Record<string, { hooks: { command: string; args: string[] }[] }[]> } }
const source = JSON.parse(readFileSync('resources/decision-protocol/hooks/hooks.json', 'utf8')) as { hooks: Record<string, { hooks: { command: string }[] }[]> }

it('Windows: every hook starts signoff.exe itself, with the same words', () => {
  const made = directHooks(source)
  for (const [event, list] of Object.entries(source.hooks)) list.forEach((e, i) => e.hooks.forEach((h, k) => {
    const d = made.hooks[event][i].hooks[k]
    expect(d.command).toBe('${CLAUDE_PLUGIN_ROOT}/bin/signoff.exe')
    expect(d.args.join(' ')).toBe(h.command.replace('"${CLAUDE_PLUGIN_ROOT}"/bin/signoff ', ''))
  }))
  expect(made.hooks.PermissionRequest[0].hooks[0]).toMatchObject({ args: ['hook', 'permission'], timeout: 600 })
})
it('stops the packaging when a hook does something else', () => {
  expect(() => directHooks({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } })).toThrow('does not start signoff')
})
