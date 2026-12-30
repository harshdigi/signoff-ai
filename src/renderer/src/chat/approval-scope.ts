// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// The file or folder a permission request is about, when it is outside the folder open in the app.
// Only for tools that name a path (Read, Edit, Write, Glob, Grep, NotebookEdit…); a shell command's paths are not guessed.
// Shown on the card so it is clear a Claude session asks to go there. Nothing is refused because of it.
export function outsidePath(input: Record<string, unknown>, folder: string | null): string | null {
  if (!folder) return null
  const p = [input.file_path, input.notebook_path, input.path].find((v): v is string => typeof v === 'string' && /^(\/|[a-z]:[\\/])/i.test(v))
  if (!p) return null
  // A Windows path (C:\work): both slashes and any capitals name the same place.
  const plain = (x: string): string => (/^[a-z]:/i.test(x) ? x.replace(/\\/g, '/').toLowerCase() : x).replace(/\/+$/, '')
  return plain(p) === plain(folder) || plain(p).startsWith(plain(folder) + '/') ? null : p
}
