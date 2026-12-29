// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import type { PermissionReply } from '../shared/cli-wire'
import { askApp } from './app-client'

// signoff mcp: the --permission-prompt-tool for chat sessions (IDE/D10).
// - Claude Code calls `approve` with {tool_name, input, tool_use_id} (checked with a live probe on 2.1.291).
// - The running app files the request, waits for your answer in its window and signs it (main/approval-desk.ts);
//   its JSON comes back as text. This program never reads or writes an answer itself.
// - No timeout: an unanswered prompt waits, as it would in the terminal. Interrupting the turn ends it.
// - App not running, or you chose "answer in the terminal" (this tool has no terminal prompt): refused, with the reason.
export async function runMcp(session: string): Promise<void> {
  const server = new McpServer({ name: 'decide', version: '0.1.0' })
  server.registerTool('approve', {
    description: 'Ask the user in Signoff AI to allow or deny a tool call',
    inputSchema: { tool_name: z.string(), input: z.record(z.string(), z.unknown()), tool_use_id: z.string().optional() }
  }, async ({ tool_name, input, tool_use_id }) => {
    const r = await askApp<PermissionReply>({ op: 'permission', ask: { session, tool: tool_name, input, toolUseId: tool_use_id }, waitMs: null })
    const decision = r?.decision ?? { behavior: 'deny', message: r ? 'The user did not answer this in Signoff AI.' : 'Signoff AI is not running, so nobody could be asked.' }
    return { content: [{ type: 'text', text: JSON.stringify(decision) }] }
  })
  await server.connect(new StdioServerTransport())
}
