// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { readFileSync } from 'fs'
import { main } from './hook-activity'

// Entry of out/cli/hook-activity.cjs: node hook-activity.cjs <Event>, hook JSON on stdin.
const startedAt = Date.now() // the hook's own start: orders async hooks that finish out of order
process.exitCode = main(process.argv[2], readFileSync(0, 'utf8'), startedAt)
