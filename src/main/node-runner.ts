// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../shared/path'
import type { NodeRunner } from './addon-check'

// The Node that add-on checks run (addon-check.ts: `node --input-type=module --check`).
// - It was the app's own binary run as Node. That switch is off now (SIGNOFF-61, finding H7), so it is your Node,
//   found on PATH by resources/node-if-any.sh.
// - No Node on this Mac: the script reads the code and ends well, so the syntax check is skipped. The manifest and
//   import checks do not need Node and still run.
// - Windows runs no such script: Node is started by its name, and addon-check.ts skips the check when there is none.
export const NODE_IF_ANY = 'node-if-any.sh'
export const nodeRunner = (resources: string, env: NodeJS.ProcessEnv): NodeRunner =>
  process.platform === 'win32' ? { bin: 'node.exe', env, mayBeMissing: true } : { bin: join(resources, NODE_IF_ANY), env }
