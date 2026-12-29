// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Your login shell. SHELL is not set (some launchers clear it): the system's usual one, zsh on macOS and bash elsewhere.
export const userShell = (env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string =>
  env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
