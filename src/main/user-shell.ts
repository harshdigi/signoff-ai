// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// How it is told to run one command, or none (an open terminal): as a login shell, so your profile's PATH is there.
// Windows: PowerShell, which reads your profile by itself.
const windows = process.platform === 'win32'
export const openShellArgs = (): string[] => (windows ? ['-NoLogo'] : ['-l'])
export const shellCommandArgs = (command: string): string[] => (windows ? ['-NoLogo', '-Command', command] : ['-lic', command])

// Your login shell. SHELL is not set (some launchers clear it): the system's usual one, zsh on macOS, bash on Linux.
// Windows has no SHELL: Windows PowerShell, which every Windows 10 and 11 has.
export const userShell = (env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string =>
  platform === 'win32' ? 'powershell.exe' : env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
