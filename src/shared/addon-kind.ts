// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AddonManifest } from './addon-api'

// Two kinds of add-on (SIGNOFF-61):
// - data-only ("a look"): no entry, only JSON contributions (themes, icon themes, languages). No code runs, so it
//   needs no frame, no question to the user and no developer tools;
// - code: has an entry. Runs in its own closed frame, after the user allowed it in a macOS dialog.
// Code add-ons stay behind developer tools until the sandbox has been reviewed: flip this one constant then.
export const CODE_ADDONS_NEED_DEVELOPER_TOOLS = true

export const isDataOnly = (manifest: Pick<AddonManifest, 'entry'>): boolean => manifest.entry === undefined

// Whether an add-on of this kind may be listed, served and loaded at all, given the developer switch.
export const addonKindAllowed = (manifest: Pick<AddonManifest, 'entry'>, developerOn: boolean): boolean =>
  isDataOnly(manifest) || !CODE_ADDONS_NEED_DEVELOPER_TOOLS || developerOn
