// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { folderHashWith } from './addon-manifest'

// The three add-ons the app's author handed out before their work moved into the app (SIGNOFF-63): file icons, the
// git grammars with file type choices, and the TypeScript and Ruby language servers.
// - Known by id AND content: the hash of each shipped folder (step 5, built from microsoft/vscode 1.148.0), with
//   Finder's .DS_Store files left out. addon.json carries no marker to rely on, so the content is the proof.
// - An add-on that only reuses one of these ids, or a shipped one you changed, is an add-on like any other.
// - A match is listed as "Now built into Signoff AI": not loaded, never asked about, and removable.
export const NOW_BUILT_IN = 'Now built into Signoff AI'
export const SHIPPED_ADDONS: Readonly<Record<string, readonly string[]>> = {
  'seti-icons': ['73f452004dd79a554fd6f188a8e0bbffc14470b626050cdf1b7056313dfdf67c'],
  'vscode-languages': ['9b2d3d707d81a7f6bed8579b7c1faa4b2090d6c94947cdf37f2f2841a74369a7'],
  'language-servers': ['eee76208da1cbb43251b6332ac65c9bbac133e005e3c4f06ffbef0c842bc9193']
}
// The add-on whose "extensions" setting became the app's fileTypes setting (settings.ts adoptFileTypes).
export const FILE_TYPES_ADDON = 'vscode-languages'

const FINDER_FILE = (name: string): boolean => name === '.DS_Store'
export const shippedHash = (folder: string): string => folderHashWith(folder, null, FINDER_FILE).hash

// shipped: the known versions, by id (tests pass their own).
export function nowBuiltIn(id: string, folder: string, shipped: Readonly<Record<string, readonly string[]>>): boolean {
  const known = shipped[id]
  return !!known?.length && known.includes(shippedHash(folder))
}
