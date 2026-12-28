// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Stands in for jschardet (LGPL-2.1), which @codingame/monaco-vscode-api imports only to guess a file's encoding in
// VS Code's own file service. The app reads files through main as UTF-8 and never calls it; this keeps the LGPL code
// out of the bundle. A call fails loudly instead of guessing.
export function detect(): never {
  throw new Error('encoding detection is not part of Signoff AI (jschardet is not bundled)')
}
export default { detect }
