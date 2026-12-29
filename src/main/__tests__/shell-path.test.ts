// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { mkdtempSync, realpathSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { runGit } from '../git-run'
import { holdIpcUntilShellPath, READS_BEFORE_PATH } from '../ipc-shell-path'
import { userShell } from '../user-shell'
import { loadShellPath, shellPathKnown, withShellPath } from '../shell-env'

// SIGNOFF-60: the login shell's PATH is read while the window opens; only what starts a program waits for it.
type Done = (error: Error | null, stdout: string) => void
const slowShell = (): { read: (shell: string, done: Done) => void; answer: Done; shell: () => string } => {
  let done: Done = () => {}
  let asked = ''
  return { read: (shell, d) => { asked = shell; done = d }, answer: (e, out) => done(e, out), shell: () => asked }
}
const settled = async (p: Promise<unknown>): Promise<boolean> => {
  let yes = false
  void p.then(() => { yes = true }, () => { yes = true })
  for (let i = 0; i < 20; i++) await Promise.resolve()
  return yes
}
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'shell-path-')))
const realPath = process.env.PATH
afterEach(async () => {
  process.env.PATH = realPath
  await loadShellPath(() => {}, {}, (_s, done) => done(null, '')) // nothing waits in the next test
  vi.restoreAllMocks()
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('the login shell PATH', () => {
  it('is read without blocking, set when the shell answers, and followed by the step given', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/fish', PATH: '/usr/bin' }
    const shell = slowShell()
    const order: string[] = []
    const known = loadShellPath(() => order.push(`then ${env.PATH}`), env, shell.read)
    void shellPathKnown().then(() => order.push('waiter'))
    expect([shell.shell(), env.PATH, await settled(known)]).toEqual(['/bin/fish', '/usr/bin', false])
    shell.answer(null, 'motd from the profile\n__PATH__/opt/homebrew/bin:/usr/bin')
    await known
    await shellPathKnown()
    expect(env.PATH).toBe('/opt/homebrew/bin:/usr/bin')
    expect(order).toEqual(['then /opt/homebrew/bin:/usr/bin', 'waiter'])
  })

  it('keeps the PATH it had when the shell fails or times out, says why, and lets everything go on', async () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin' }
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const shell = slowShell()
    const then = vi.fn()
    const known = loadShellPath(then, env, shell.read)
    shell.answer(new Error('spawnSync /bin/zsh ETIMEDOUT'), '')
    await known
    expect([env.PATH, shell.shell(), then.mock.calls.length]).toEqual(['/usr/bin:/bin', userShell({}), 1])
    expect(said).toHaveBeenCalledWith('could not read PATH from the login shell:', 'spawnSync /bin/zsh ETIMEDOUT')
  })

  it('reaches an environment copied before it was known', async () => {
    const shell = slowShell()
    const known = loadShellPath(() => {}, process.env, shell.read)
    const copy = withShellPath({ ...process.env, DECISION_IDE_APP: '1' })
    shell.answer(null, `__PATH__/from/the/shell:${realPath}`)
    await known
    await Promise.resolve()
    expect([copy.PATH, copy.DECISION_IDE_APP]).toEqual([`/from/the/shell:${realPath}`, '1'])
  })

  it('git starts only once it is known: found on the shell PATH, not on the bare one', async () => {
    execFileSync('git', ['init', '-q'], { cwd: dir })
    const shell = slowShell()
    process.env.PATH = join(dir, 'no-git-here')
    const known = loadShellPath(() => {}, process.env, shell.read)
    const top = runGit(dir, ['rev-parse', '--show-toplevel'])
    expect(await settled(top)).toBe(false)
    shell.answer(null, `__PATH__${realPath}`)
    await known
    expect((await top).trim()).toBe(dir)
  })
})

describe('calls from the window while PATH is being read', () => {
  const fakeIpc = (): { handle: (channel: string, fn: (e: never, ...a: unknown[]) => unknown) => void; invoke: (channel: string, ...a: unknown[]) => unknown } => {
    const handlers = new Map<string, (e: never, ...a: unknown[]) => unknown>()
    return { handle: (channel, fn) => void handlers.set(channel, fn), invoke: (channel, ...a) => handlers.get(channel)!(undefined as never, ...a) }
  }

  it('first-screen reads answer at once; a call that may start a program waits; afterwards nothing waits', async () => {
    const ipc = fakeIpc()
    let pathKnown = (): void => {}
    const known = new Promise<void>((r) => { pathKnown = r })
    holdIpcUntilShellPath(ipc as never, () => known)
    const started: string[] = []
    ipc.handle('board:state', () => 'the board')
    ipc.handle('chat:send', (_e, text) => { started.push(String(text)); return 'sent' })
    expect(ipc.invoke('board:state')).toBe('the board')
    const sending = ipc.invoke('chat:send', 'hello') as Promise<string>
    expect([await settled(sending), started]).toEqual([false, []])
    pathKnown()
    expect([await sending, started]).toEqual(['sent', ['hello']])
    expect(ipc.invoke('chat:send', 'again')).toBe('sent') // not a promise any more: exactly the handler's answer
  })

  it('only reads are let through early', () => {
    const starts = [...READS_BEFORE_PATH].filter((c) => /send|create|spawn|run|start|install|login|write|open|wake|deliver|restart|resume/i.test(c))
    expect(starts).toEqual([])
  })
})
