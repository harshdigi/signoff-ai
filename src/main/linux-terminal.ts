// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { delimiter, join } from '../shared/path'
import { accessSync, constants } from 'fs'

// "Open in Terminal" on Linux. There is no one way to open a terminal: these are tried in order, the first two being
// the desktop's own choice. Each is given the script to run.
const TERMINALS: [string, string[]][] = [
  ['xdg-terminal-exec', []], ['x-terminal-emulator', ['-e']], ['gnome-terminal', ['--']], ['konsole', ['-e']],
  ['xfce4-terminal', ['-x']], ['kitty', []], ['alacritty', ['-e']], ['foot', []], ['xterm', ['-e']]
]
const onPath = (name: string, path: string): boolean => path.split(delimiter).some((dir) => {
  try { accessSync(join(dir, name), constants.X_OK); return true } catch { return false }
})
// null: none of them is installed.
export function terminalFor(script: string, path: string = process.env.PATH ?? ''): { command: string; args: string[] } | null {
  const found = TERMINALS.find(([name]) => onPath(name, path))
  return found ? { command: found[0], args: [...found[1], script] } : null
}
