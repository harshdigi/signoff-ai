// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Shows the website on this computer only: npm run preview:site, then open http://127.0.0.1:4174/
// Sends parts of a file when asked (Range), which a browser needs to jump around in a clip. Signing in does not work here.
import { createReadStream, existsSync, statSync } from 'fs'
import { createServer } from 'http'
import { dirname, extname, join, normalize } from 'path'
import { fileURLToPath } from 'url'

const SITE = join(dirname(fileURLToPath(import.meta.url)), '../firebase/site'), PORT = Number(process.argv[2] ?? 4174)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.mp4': 'video/mp4', '.sh': 'text/plain' }
createServer((req, res) => {
  const asked = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const file = join(SITE, normalize(asked), asked.endsWith('/') ? 'index.html' : '')
  if (!file.startsWith(SITE) || !existsSync(file) || !statSync(file).isFile()) return void res.writeHead(404).end('Not found')
  const size = statSync(file).size, range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
  const from = range ? Number(range[1]) : 0, to = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (from >= size) return void res.writeHead(size ? 416 : 200).end()
  res.writeHead(range ? 206 : 200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Content-Length': to - from + 1, 'Cache-Control': 'no-cache', ...(range && { 'Content-Range': `bytes ${from}-${to}/${size}` }) })
  createReadStream(file, { start: from, end: to }).pipe(res)
}).listen(PORT, '127.0.0.1', () => console.log(`http://127.0.0.1:${PORT}/`))
