// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Every test of chat.test.ts again, with the sessions on Signoff's own host instead of tmux (SIGNOFF-70).
process.env.SIGNOFF_TEST_HOST = 'own'
await import('./chat.test')
export {}
