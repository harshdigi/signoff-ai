// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// A tiny language server for the lsp-host tests: LSP over stdin/stdout, no packages.
// - initialize: definition, references, hover; changes synced in full (1) or as changes (2) by FAKE_LSP_SYNC.
// - didOpen: publishes one diagnostic naming the file. definition: lib/a.rb line 2, and a file outside the root.
// - asks the client for configuration once initialized, and reports the answer in its hover text.
// - FAKE_LSP_CRASH=1: exits during initialize.
let buf = Buffer.alloc(0)
let root = ''
let config = 'none'
let nextId = 1000
const send = (m) => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m }))
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`)
  process.stdout.write(body)
}
const handle = (m) => {
  if (m.id !== undefined && !m.method) { config = JSON.stringify(m.result); return } // an answer to our own request
  if (m.method === 'initialize') {
    if (process.env.FAKE_LSP_CRASH) process.exit(3)
    root = m.params.rootUri
    send({ id: m.id, result: { capabilities: { textDocumentSync: Number(process.env.FAKE_LSP_SYNC ?? 2), definitionProvider: true, referencesProvider: true, hoverProvider: true } } })
  } else if (m.method === 'initialized') send({ id: nextId++, method: 'workspace/configuration', params: { items: [{ section: 'x' }] } })
  else if (m.method === 'textDocument/didOpen') send({ method: 'textDocument/publishDiagnostics', params: { uri: m.params.textDocument.uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 1, message: `opened ${m.params.textDocument.text.length}` }] } })
  else if (m.method === 'textDocument/didChange') send({ method: 'textDocument/publishDiagnostics', params: { uri: m.params.textDocument.uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, message: `changed ${JSON.stringify(m.params.contentChanges)}` }] } })
  else if (m.method === 'textDocument/definition') send({ id: m.id, result: [{ uri: `${root}/lib/a.rb`, range: { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } } }, { uri: 'file:///etc/hosts', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } }] })
  else if (m.method === 'textDocument/hover') send({ id: m.id, result: { contents: { kind: 'markdown', value: `hover ${m.params.position.line} config ${config}` } } })
  else if (m.method === 'shutdown') send({ id: m.id, result: null })
  else if (m.method === 'exit') process.exit(0)
  else if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: `no ${m.method}` } })
}
process.stdin.on('data', (d) => {
  buf = Buffer.concat([buf, d])
  for (;;) {
    const end = buf.indexOf('\r\n\r\n')
    if (end < 0) return
    const len = Number(/Content-Length: (\d+)/i.exec(buf.slice(0, end).toString())[1])
    if (buf.length < end + 4 + len) return
    const body = buf.slice(end + 4, end + 4 + len).toString()
    buf = buf.slice(end + 4 + len)
    handle(JSON.parse(body))
  }
})
