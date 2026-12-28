// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
declare module '*.sql?raw' {
  const sql: string
  export default sql
}
// Any other file as text (the add-on guide bundles the contract and the example add-on this way).
declare module '*?raw' {
  const text: string
  export default text
}
// Baked in at build time (electron.vite.config.ts): the commit and git remote this app was built from.
declare const __CORE_BUILD__: { commit: string | null; source: string | null; dirty: boolean }
