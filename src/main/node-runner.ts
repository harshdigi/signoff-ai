// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from 'path'
import type { NodeRunner } from './addon-check'

// The Node that add-on checks run (addon-check.ts: `node --input-type=module --check`).
// - It was the app's own binary run as Node. That switch is off now (SIGNOFF-61, finding H7), so it is your Node,
//   found on PATH by resources/node-if-any.sh.
// - No Node on this Mac: the script reads the code and ends well, so the syntax check is skipped. The manifest and
//   import checks do not need Node and still run.
export const NODE_IF_ANY = 'node-if-any.sh'
export const nodeRunner = (resources: string, env: NodeJS.ProcessEnv): NodeRunner => ({ bin: join(resources, NODE_IF_ANY), env })
