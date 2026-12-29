// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { openStore } from '../../main/store'
import { pendingApprovals } from '../../shared/approvals'
import { startTestApp } from '../../main/__tests__/test-app'
import { touchSession } from '../../shared/board'

// signoff mcp end to end: an MCP client calls `approve` the way Claude Code does; the app (a stand-in here) files the
// prompt, and the answer made in its window comes back signed.
const CLI = join(__dirname, '../../../out/cli/decide.cjs')

describe('signoff mcp', () => {
  it('blocks the approve call until the user answers, then returns the answer as text JSON', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcp-'))
    const dbPath = join(dir, 'board.db')
    const db = openStore(dbPath)
    touchSession(db, 'chat-1', {})
    const app = await startTestApp(dir, db)
    const transport = new StdioClientTransport({ command: 'node', args: [CLI, 'mcp'], env: { PATH: process.env.PATH!, DECISION_IDE_DB: dbPath, DECISION_IDE_SESSION: 'chat-1' } })
    const client = new Client({ name: 'test', version: '0' })
    await client.connect(transport)
    try {
      expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['approve'])
      const call = client.callTool({ name: 'approve', arguments: { tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'tu1' } })
      let pending = pendingApprovals(db)
      for (let i = 0; i < 40 && !pending.length; i++) {
        await new Promise((r) => setTimeout(r, 100))
        pending = pendingApprovals(db)
      }
      expect(pending.map((p) => [p.session_id, p.tool_name, p.tool_use_id])).toEqual([['chat-1', 'Bash', 'tu1']])
      app.desk.answer(pending[0].id, { allow: false, message: 'not now' })
      expect(await call).toEqual({ content: [{ type: 'text', text: JSON.stringify({ behavior: 'deny', message: 'not now' }) }] })
      // SIGNOFF-61, the app not running: nobody can be asked, so the call is refused with the reason, and no card is left.
      app.stop()
      expect(await client.callTool({ name: 'approve', arguments: { tool_name: 'Bash', input: { command: 'rm -rf /' } } })).toEqual({ content: [{ type: 'text', text: JSON.stringify({ behavior: 'deny', message: 'Signoff AI is not running, so nobody could be asked.' }) }] })
      expect(pendingApprovals(db)).toEqual([])
    } finally {
      app.stop()
      await client.close()
    }
  }, 15000)
})
