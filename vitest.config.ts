// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { configDefaults, defineConfig } from 'vitest/config'

// Tests of what the app does not have on Windows. Each line says why; everything else runs there too.
const NOT_ON_WINDOWS: Record<string, string> = {
  'tmux.test.ts': 'there is no tmux',
  'chat.test.ts': 'the same tests on tmux; chat-own-host.test.ts runs all of them on the app\'s own host',
  'session-hosts.test.ts': 'choosing between tmux and the own host',
  'own-host.test.ts': 'its programs are Unix shell scripts; every-system.test.ts and chat-own-host.test.ts cover the host',
  'integration.test.ts': 'Signoff from your own terminal: zsh and bash only',
  'shell-path.test.ts': 'reading PATH from the login shell: Windows gives every program the same PATH',
  'core-*.test.ts': 'building your own copy of the app: macOS only',
  'speech.test.ts': 'voice input: macOS only',
  'linux.test.ts': 'Linux only',
  'funes-hub.test.ts': 'one funes for all sessions: not on Windows yet'
}

export default defineConfig({
  // Windows starts programs far slower, and many tests start several.
  test: { testTimeout: process.platform === 'win32' ? 30_000 : 5000, hookTimeout: process.platform === 'win32' ? 30_000 : 10_000, exclude: [...configDefaults.exclude, ...(process.platform === 'win32' ? Object.keys(NOT_ON_WINDOWS).map((f) => `src/main/__tests__/${f}`) : [])] }
})
