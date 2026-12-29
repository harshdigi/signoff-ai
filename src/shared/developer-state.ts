// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// The developer switch, as the main process answers developer:state and developer:ask (main/developer-mode.ts).
// - on: add-ons, their language servers, Customize Signoff and your own build are available.
// - migrated: switched on by the app because add-ons were already there, not by you.
// Types only: main, the preload and the window share this one shape.
export type DeveloperState = { on: boolean; migrated: boolean }
