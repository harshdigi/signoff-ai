// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { writeFileSync } from 'fs'
import { afterAll, describe, expect, it } from 'vitest'
import { join } from '../../shared/path'
import { commandsOf, namedByUser, searchesTooWide } from '../../shared/search-limit'
import { searchStopped } from '../search-guard'
import { clear, folderFor } from './any-system'

// SIGNOFF-83: "analyse google-photos" made Claude run find ~, and macOS asked about Desktop, Music and more.
const home = '/Users/sam'
const project = '/Users/sam/code/shop'
const bash = (command: string, cwd = project): string | null => searchesTooWide({ tool: 'Bash', input: { command }, cwd, home })

describe.skipIf(process.platform === 'win32')('a search through your home folder', () => {
  it.each([
    [`cd ${project}; find . -maxdepth 4 -iname '*photo*'; find ~ -maxdepth 4 -iname '*photo*' 2>/dev/null`, home],
    ['find "$HOME" -name x', home], ['find ${HOME}/ -name x', home], ['find /Users/sam -name x', home], ['find -L ~ -name x', home],
    ['find / -name x', '/'], ['find /Users -name x', '/Users'], ['cd ~ && grep -rn token .', home], ['cd && rg token', home],
    ['rg token ~', home], ['grep -r token $HOME | head', home], ['ls -R ~', home], ['ls ~/*/notes', home], ['du -sh ~/*', home], ['du -d 1 ~', home],
    ['fd photo ~', home], ['echo "$(find ~ -name x)"', home], ['sudo find ~ -name x', home], ['F=1 find ~ -name x', home], ['/usr/bin/find ~ -name x', home],
    ['find ~/Desktop ~/Downloads -name x', '/Users/sam/Desktop'], ['find ~/Music/Music -name x', '/Users/sam/Music/Music']
  ])('is stopped: %s', (command, folder) => expect(bash(command)).toBe(folder))

  it.each([
    'find . -name x', `find ${project} -name x`, 'grep -rn "find ~" src', 'rg "/" src', 'grep -r "~" .', 'rg token', 'ls ~', 'ls -la ~/code', 'find ~ -maxdepth 1 -name "*.md"',
    'find ~/code -name x', 'cat ~/.zshrc', 'grep token ~/.npmrc', 'find ~/Documents/other-project -name x', 'git commit -m "stop find ~ here"',
    "echo 'find ~ -name x'", 'cat > run.sh <<EOF\nfind ~ -name x\nEOF\nchmod +x run.sh', 'npm test', 'tree -L 1 ~', 'find ../shop-api -name x', ''
  ])('is not one: %s', (command) => expect(bash(command)).toBeNull())

  it('a project kept in Documents may look through Documents, but not the whole home folder', () => {
    expect([bash('find ~/Documents -name x', '/Users/sam/Documents/shop'), bash('find ~ -name x', '/Users/sam/Documents/shop')]).toEqual([null, home])
  })

  it('the Grep and Glob tools count too', () => {
    const ask = (tool: string, input: Record<string, unknown>): string | null => searchesTooWide({ tool, input, cwd: project, home })
    expect([ask('Grep', { pattern: 'x', path: home }), ask('Glob', { pattern: '~/**/*photo*' }), ask('Glob', { pattern: '**/*.ts', path: '/Users/sam/Music' })]).toEqual([home, home, '/Users/sam/Music'])
    expect([ask('Grep', { pattern: 'x' }), ask('Glob', { pattern: '**/*.ts' }), ask('Read', { file_path: '/Users/sam/notes.md' })]).toEqual([null, null, null])
  })

  it('a folder you named is searched', () => {
    const named = (folder: string, ...prompts: string[]): boolean => namedByUser(folder, prompts, home)
    expect([named('/Users/sam/Downloads', 'it is in my Downloads'), named('/Users/sam/Desktop', 'look in ~/Desktop'), named('/Users/sam/Music', 'the music folder'), named(home, 'search my whole mac for it')]).toEqual([true, true, true, true])
    expect([named(home, 'analyse google-photos'), named('/Users/sam/Library', 'add a library for dates'), named('/Users/sam/Music', 'fix the music player'), named(home, 'it is in my Downloads')]).toEqual([false, false, false, false])
  })

  it('reads commands as the shell does', () => {
    expect(commandsOf(`a "b c" 'd;e' | f \\\n g && (h $(i j))`)).toEqual([['a', 'b c', 'd;e'], ['f', 'g'], ['h'], ['i', 'j']])
  })
})

describe('the hook before a command', () => {
  const dir = folderFor('search-limit-')
  afterAll(() => clear(dir))
  const transcript = join(dir, 't.jsonl')
  const input = (command: string): string => JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command }, cwd: project, transcript_path: transcript })
  const said = (text: string): void => writeFileSync(transcript, JSON.stringify({ type: 'user', uuid: 'u1', timestamp: '2026-12-30T10:00:00Z', message: { role: 'user', content: text } }) + '\n')

  it.skipIf(process.platform === 'win32')('says why and what to do instead, until you name the folder', () => {
    said('analyse google-photos')
    expect(searchStopped(input('find ~/Downloads -name x'), true, 'darwin', home)).toBe(
      `Signoff AI stopped this search: it would go through /Users/sam/Downloads, and macOS would ask the user about their Desktop, Documents, Music and Photos. Search inside the project (${project}) instead. If what you need is not there, tell the user and ask which folder it is in; once they name a folder, you can search it.`)
    said('it is in my downloads')
    expect(searchStopped(input('find ~/Downloads -name x'), true, 'darwin', home)).toBeNull()
  })

  it('leaves your own terminal, Windows and Linux alone', () => {
    said('analyse google-photos')
    expect([searchStopped(input('find ~ -name x'), false, 'darwin', home), searchStopped(input('find ~ -name x'), true, 'linux', home), searchStopped(input('find ~ -name x'), true, 'win32', home)]).toEqual([null, null, null])
  })
})
