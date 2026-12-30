// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Every running process, from the system's own tool: ps, or on Windows PowerShell (Windows has no ps).
// - The Windows one prints the same columns as ps, so one reader takes both (main/processes.ts parsePs).
// - cpu there: processor time over the process's age, as Linux's ps counts it.
// - Windows PowerShell takes about a second; it is started without your profile.
export type ListCommand = { command: string; args: string[] }

const WINDOWS_LIST = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  '$now = Get-Date',
  'Get-CimInstance Win32_Process | ForEach-Object {',
  '  $age = if ($_.CreationDate) { $now - $_.CreationDate } else { [TimeSpan]::Zero }',
  '  $cpu = if ($age.TotalSeconds -ge 1) { ($_.KernelModeTime + $_.UserModeTime) / 100000 / $age.TotalSeconds } else { 0 }',
  '  $what = if ($_.CommandLine) { $_.CommandLine -replace "\\s+", " " } else { $_.Name }',
  '  [string]::Format([Globalization.CultureInfo]::InvariantCulture, "{0} {1} {2:0.0} {3} {4}-{5:00}:{6:00}:{7:00} {8}", $_.ProcessId, $_.ParentProcessId, $cpu, [math]::Floor($_.WorkingSetSize / 1024), $age.Days, $age.Hours, $age.Minutes, $age.Seconds, $what)',
  '}'
].join('\n')

export const processList = (platform: NodeJS.Platform = process.platform): ListCommand => platform === 'win32'
  ? { command: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WINDOWS_LIST, 'utf16le').toString('base64')] }
  : { command: 'ps', args: ['-A', '-o', 'pid=,ppid=,pcpu=,rss=,etime=,command='] }

// The program a command line starts, without its folder and .exe: "C:\Program Files\x\claude.exe" --resume → claude.
export function programOf(commandLine: string): string {
  const m = /^\s*(?:"([^"]+)"|(\S+))/.exec(commandLine)
  return (m?.[1] ?? m?.[2] ?? '').split(/[\\/]/).pop()!.replace(/\.exe$/i, '')
}
