// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdirSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from 'fs'

import { join } from 'path/posix'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { claudeScratch, IMAGE_MAX_BYTES, isImage, localImage, type ImagePlaces } from '../visual-images'
import { clear, folderFor, WINDOWS } from './any-system'
import { slashed } from '../../shared/system-paths'

// A local picture in a message is read by main, only from the session's folders, only as an image (SIGNOFF-61).
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16])
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1')
const WEBP = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'latin1')
const SVG = '<?xml version="1.0"?>\n<!-- a plot -->\n<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><rect width="4" height="4"/></svg>'
let top: string
let repo: string
let scratch: string
let places: ImagePlaces
const uid = process.getuid?.() ?? 501 // Windows has no user ids, and no such folder

beforeAll(() => {
  top = folderFor('visual-images-')
  repo = join(top, 'shop_service')
  mkdirSync(join(repo, 'tmp'), { recursive: true })
  writeFileSync(join(repo, 'tmp/plot.png'), PNG)
  writeFileSync(join(repo, 'tmp/photo.JPG'), JPEG)
  writeFileSync(join(repo, 'tmp/a.gif'), GIF)
  writeFileSync(join(repo, 'tmp/a.webp'), WEBP)
  writeFileSync(join(repo, 'tmp/my plot.svg'), SVG)
  writeFileSync(join(repo, 'tmp/notes.png'), 'just text, named .png')
  writeFileSync(join(repo, 'tmp/page.svg'), '<html><script>alert(1)</script></html>')
  writeFileSync(join(repo, 'tmp/keys.txt'), 'secret')
  writeFileSync(join(repo, 'tmp/huge.png'), PNG)
  truncateSync(join(repo, 'tmp/huge.png'), IMAGE_MAX_BYTES + 1)
  // Outside every allowed folder: a real image, and a link to it from inside the repo.
  writeFileSync(join(top, 'private.png'), PNG)
  symlinkSync(join(top, 'private.png'), join(repo, 'tmp/link.png'))
  // Claude Code's scratch folders of this user, as the app finds them: <tmp>/claude-<uid>/…/scratchpad/…
  scratch = join(top, 'tmp', `claude-${uid}`)
  mkdirSync(join(scratch, 's/123/scratchpad/out'), { recursive: true })
  mkdirSync(join(scratch, 'tasks'), { recursive: true })
  writeFileSync(join(scratch, 's/123/scratchpad/out/chart.png'), PNG)
  writeFileSync(join(scratch, 'tasks/scratchpad'), PNG) // a file with that name, not a folder
  writeFileSync(join(scratch, 'tasks/shot.png'), PNG)
  places = { folders: [repo], bases: [repo], scratch }
})
afterAll(() => clear(top))
const url = (type: string, bytes: Buffer | string): { ok: true; url: string } => ({ ok: true, url: `data:${type};base64,${Buffer.from(bytes).toString('base64')}` })
const refused = (src: string, p = places): string => {
  const a = localImage(src, p)
  return a.ok ? 'shown' : a.why
}

describe('a picture inside the session’s folders', () => {
  it('is handed back as a data: URL of its own type', () => {
    expect(localImage('tmp/plot.png', places)).toEqual(url('image/png', PNG))
    expect(localImage(join(repo, 'tmp/plot.png'), places)).toEqual(url('image/png', PNG))
    expect(localImage('tmp/photo.JPG', places)).toEqual(url('image/jpeg', JPEG))
    expect(localImage('tmp/a.gif', places)).toEqual(url('image/gif', GIF))
    expect(localImage('tmp/a.webp', places)).toEqual(url('image/webp', WEBP))
    expect(localImage('tmp/my%20plot.svg', places)).toEqual(url('image/svg+xml', SVG)) // a path as Markdown writes it
  })
  it('an SVG is only ever an image: its type says so, and the window draws it with <img>, where its scripts do not run', () => {
    const a = localImage('tmp/my plot.svg', places)
    expect(a.ok && a.url.startsWith('data:image/svg+xml;base64,')).toBe(true)
    const view = readFileSync(join(slashed(__dirname), '../../renderer/src/visuals/LocalImage.tsx'), 'utf8')
    expect(view.match(/<img /g)).toHaveLength(2)
    for (const way of ['dangerouslySetInnerHTML', '<object', '<embed', '<iframe', 'innerHTML', '<svg']) expect(view, way).not.toContain(way)
    // Mermaid's own SVG goes the same way.
    const mermaid = readFileSync(join(slashed(__dirname), '../../renderer/src/visuals/Mermaid.tsx'), 'utf8')
    expect(mermaid).toContain("securityLevel: 'strict'")
    expect(mermaid).toContain('<img src={url}')
    for (const way of ['dangerouslySetInnerHTML', 'innerHTML']) expect(mermaid, way).not.toContain(way)
  })
  it('a relative path is tried in each base, in order', () => {
    const other = join(top, 'shop_web')
    mkdirSync(join(other, 'tmp'), { recursive: true })
    writeFileSync(join(other, 'tmp/only-here.png'), PNG)
    expect(localImage('tmp/only-here.png', { ...places, folders: [repo, other], bases: [repo, other] })).toEqual(url('image/png', PNG))
    expect(refused('tmp/only-here.png')).toBe('No such file')
  })
  it('one in a scratch folder of this user is shown; other files under Claude Code’s temp folder are not', () => {
    expect(localImage(join(scratch, 's/123/scratchpad/out/chart.png'), places)).toEqual(url('image/png', PNG))
    expect(refused(join(scratch, 'tasks/shot.png'))).toBe("Outside this session's folders: not shown")
    expect(refused(join(scratch, 's/123/scratchpad/out/chart.png'), { ...places, scratch: null })).toBe("Outside this session's folders: not shown")
  })
})

describe('a picture that is refused', () => {
  it('outside the folders: by an absolute path, by "..", or through a symlink', () => {
    const outside = "Outside this session's folders: not shown"
    expect(refused(join(top, 'private.png'))).toBe(outside)
    expect(refused('../private.png')).toBe(outside)
    expect(refused('tmp/../../private.png')).toBe(outside)
    expect(refused('tmp/link.png')).toBe(outside)
  })
  it('remote, or any address with a scheme', () => {
    for (const src of ['https://example.com/a.png', 'http://example.com/a.png', 'file:///etc/a.png', 'data:image/png;base64,AAAA', 'javascript:alert(1)']) expect(refused(src), src).toBe('Only local files are shown; remote images stay blocked')
  })
  it('not an image by its name, or not that image inside', () => {
    expect(refused('tmp/keys.txt')).toBe('Only PNG, JPEG, GIF, WebP and SVG images are shown')
    expect(refused('tmp')).toBe('Only PNG, JPEG, GIF, WebP and SVG images are shown')
    expect(refused('tmp/notes.png')).toBe('Not a PNG image inside')
    expect(refused('tmp/page.svg')).toBe('Not a SVG image inside')
    expect(refused('tmp/gone.png')).toBe('No such file')
  })
  it('over the size limit', () => {
    expect(IMAGE_MAX_BYTES).toBe(10 * 1024 * 1024)
    expect(refused('tmp/huge.png')).toBe('Larger than 10 MB: not shown')
  })
})

describe('what counts as an image', () => {
  it('goes by the first bytes', () => {
    expect(isImage('image/png', PNG)).toBe(true)
    expect(isImage('image/png', JPEG)).toBe(false)
    expect(isImage('image/jpeg', JPEG)).toBe(true)
    expect(isImage('image/gif', GIF)).toBe(true)
    expect(isImage('image/webp', WEBP)).toBe(true)
    expect(isImage('image/webp', Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'latin1'))).toBe(false)
    expect(isImage('image/svg+xml', Buffer.from('<svg viewBox="0 0 1 1"/>'))).toBe(true)
    expect(isImage('image/svg+xml', Buffer.from('<!DOCTYPE svg PUBLIC "x" "y">\n<svg>'))).toBe(true)
    expect(isImage('image/svg+xml', Buffer.from('<p>about <svg></p>'))).toBe(false)
    expect(isImage('text/html', PNG)).toBe(false)
  })
})

describe('Claude Code’s scratch folder', () => {
  it.skipIf(WINDOWS)('is <tmp>/claude-<uid> when it is a real folder this user owns', () => {
    expect(claudeScratch(join(top, 'tmp'), uid)).toBe(scratch)
    expect(claudeScratch(join(top, 'tmp'), uid + 1)).toBeNull() // no such folder
    expect(claudeScratch(join(top, 'nowhere'), uid)).toBeNull()
    expect(claudeScratch(join(top, 'tmp'), null)).toBeNull() // no user ids (Windows)
  })
  it('a link left under that name is not followed', () => {
    const tmp = join(top, 'tmp2')
    mkdirSync(tmp)
    symlinkSync(repo, join(tmp, `claude-${uid}`))
    expect(claudeScratch(tmp, uid)).toBeNull()
  })
})
