// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Shortcuts are written the Mac way in the source ("⇧⌘J"); on Linux and Windows they are shown as pressed there.
// New session is Ctrl+Shift+N there: Ctrl+N belongs to a shell in a terminal.
export function keyText(text: string, platform: string): string {
  if (platform === 'darwin') return text
  return text.replace(/⌘N/g, '⇧⌘N').replace(/⇧⌘/g, 'Ctrl+Shift+').replace(/⌘/g, 'Ctrl+').replace(/⌥/g, 'Alt+')
}
