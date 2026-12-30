// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { ADDON_SCHEME, frameUrl } from '../addon-scheme'
import { allowedPermission, checkClaudeArgs, externalAllowed, isAppUrl, isSealedFrameLeaving, windowClaudeArgs } from '../security-rules'
import { LIVE_HOST, LiveFrames } from '../visual-live'

const page = { rendererDir: '/Applications/Signoff AI.app/Contents/Resources/app.asar/out/renderer' }

describe('security rules', () => {
  it("only the app's own page counts as the app", () => {
    expect(isAppUrl('file:///Applications/Signoff%20AI.app/Contents/Resources/app.asar/out/renderer/index.html#x', page)).toBe(true)
    expect(isAppUrl('file:///Applications/Signoff%20AI.app/Contents/Resources/app.asar/out/rendererX/evil.html', page)).toBe(false)
    expect(isAppUrl('file:///etc/passwd', page)).toBe(false)
    expect(isAppUrl('https://evil.example/', page)).toBe(false)
    expect(isAppUrl(undefined, page)).toBe(false)
    expect(isAppUrl('not a url', page)).toBe(false)
    const dev = { ...page, devUrl: 'http://localhost:5173' }
    expect(isAppUrl('http://localhost:5173/', dev)).toBe(true)
    expect(isAppUrl('http://localhost:5174/', dev)).toBe(false)
  })

  it('a sealed frame keeps the page it was made with: its first load passes, nothing after it does', () => {
    const live = new LiveFrames().put('<b>otp</b>')
    const addon = frameUrl('shop-notes', 'a'.repeat(64))
    expect(live.startsWith(`${ADDON_SCHEME}://${LIVE_HOST}/`)).toBe(true)
    const leaving = (frame: string | null, isMainFrame = false): boolean => isSealedFrameLeaving({ isMainFrame, frameUrl: frame }, ADDON_SCHEME)
    // First load: the new frame has no page yet, or the empty one.
    for (const empty of ['', 'about:blank']) expect(leaving(empty), empty).toBe(false)
    // After that the rule does not ask where to. A live visual's frame may go nowhere: not to an add-on's address,
    // not to another live visual's, not back to its own (a reload). The same for an add-on's frame.
    expect(isSealedFrameLeaving.length).toBe(2) // the frame and the scheme: no destination to argue about
    for (const sealed of [live, addon, live.toUpperCase(), 'SIGNOFF-ADDON://shop-notes/x/y.html']) expect(leaving(sealed), sealed).toBe(true)
    // A frame Electron cannot name is refused, not guessed.
    expect(leaving(null)).toBe(true)
    // Any other subframe is not this rule's (the page's CSP allows none: frame-src signoff-addon:).
    for (const other of ['https://example.com/', 'file:///etc/passwd', 'signoff-addon-x://a/b', 'data:text/html,x']) expect(leaving(other), other).toBe(false)
    // The main frame is never this rule's, whatever it shows: its own guard (isAppUrl) decides.
    for (const main of [live, addon, 'file:///x/out/renderer/index.html', '', null]) expect(leaving(main, true), String(main)).toBe(false)
  })
  it('the window applies both guards: the main frame by isAppUrl, a sealed frame before any request is made', () => {
    const harden = /export function hardenWindow[\s\S]*?\n}\n/.exec(readFileSync(join(__dirname, '../security.ts'), 'utf8'))![0]
    expect(harden).toContain("win.webContents.on('will-navigate', (e, url) => {\n    if (isAppUrl(url, page)) return\n    e.preventDefault()")
    expect(harden).toContain("win.webContents.on('will-frame-navigate', (e) => {\n    if (!isSealedFrameLeaving({ isMainFrame: e.isMainFrame, frameUrl: frameUrlOf(e.frame) }, ADDON_SCHEME)) return\n    e.preventDefault()")
  })

  it('links leave the app only for the web and email', () => {
    for (const u of ['https://claude.ai/x', 'http://localhost:3000', 'mailto:a@b.co']) expect([u, externalAllowed(u)]).toEqual([u, true])
    for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'vscode://file/x', 'x-apple.systempreferences:', 'decision-ide://run?skill=x', 'smb://host/share', 'nonsense'])
      expect([u, externalAllowed(u)]).toEqual([u, false])
  })

  it('the page may only write to the clipboard', () => {
    expect(allowedPermission('clipboard-sanitized-write')).toBe(true)
    for (const p of ['media', 'geolocation', 'notifications', 'openExternal', 'display-capture', 'clipboard-read']) expect([p, allowedPermission(p)]).toEqual([p, false])
  })

  it('claude never starts with a permission-skipping flag or mode', () => {
    expect(() => checkClaudeArgs(['--plugin-dir', 'x', '--permission-mode', 'plan'])).not.toThrow()
    expect(() => checkClaudeArgs(['--dangerously-skip-permissions'])).toThrow('refused to start claude with --dangerously-skip-permissions')
    expect(() => checkClaudeArgs(['--allow-dangerously-skip-permissions'])).toThrow('refused to start claude with --allow-dangerously-skip-permissions')
    expect(() => checkClaudeArgs(['--permission-mode', 'bypassPermissions'])).toThrow('refused to start claude in permission mode bypassPermissions')
  })

  it('the one-word spelling and a second mode flag are checked too', () => {
    expect(() => checkClaudeArgs(['--permission-mode=plan'])).not.toThrow()
    expect(() => checkClaudeArgs(['--permission-mode=bypassPermissions'])).toThrow('refused to start claude in permission mode bypassPermissions')
    expect(() => checkClaudeArgs(['--permission-mode', 'plan', '--permission-mode', 'bypassPermissions'])).toThrow('refused to start claude in permission mode bypassPermissions')
    expect(() => checkClaudeArgs(['--dangerously-skip-permissions=true'])).toThrow('refused to start claude with --dangerously-skip-permissions=true')
  })

  it('the window may only say which conversation a claude terminal opens', () => {
    expect(windowClaudeArgs(undefined)).toEqual([])
    expect(windowClaudeArgs(['--session-id', '0b9c8a52-7d6e-4f0a-9c1b-2e3d4f5a6b7c'])).toEqual(['--session-id', '0b9c8a52-7d6e-4f0a-9c1b-2e3d4f5a6b7c'])
    expect(windowClaudeArgs(['--resume', 'abc123'])).toEqual(['--resume', 'abc123'])
    expect(() => windowClaudeArgs(['--settings', '{"permissions":{"defaultMode":"bypassPermissions"}}'])).toThrow('refused claude argument --settings: the window may only pass --session-id or --resume with an id')
    expect(() => windowClaudeArgs(['--mcp-config', '{"mcpServers":{}}'])).toThrow('refused claude argument --mcp-config: the window may only pass --session-id or --resume with an id')
    expect(() => windowClaudeArgs(['--session-id', 'x', '-p'])).toThrow('refused claude argument -p: the window may only pass --session-id or --resume with an id')
    expect(() => windowClaudeArgs(['--session-id', '--settings'])).toThrow('refused --session-id --settings: not a conversation id')
    expect(() => windowClaudeArgs(['--session-id'])).toThrow('refused --session-id : not a conversation id')
    expect(() => windowClaudeArgs('--session-id x')).toThrow('claude arguments must be a list of words')
  })
})
