// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Just talk for now (JustTalkToggle.tsx): what the line under the chat box says in each state.
// Kept out of the component so a test can check both lines name what the switch changes.
export const JUST_TALK_SAYS = {
  off: 'Turn on to talk it through first. Claude then changes no files and posts no questions.',
  on: 'Claude only talks: it changes no files and posts no questions. Turn off to let it work.'
} as const
