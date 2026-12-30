// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// The app opens this address with a one-time code after the #, to sign you in. That page moved to /sign-in/, and every
// version of the app still comes here first. Loaded before anything is drawn, so the visit goes straight on.
if (/^#(?=.*\bport=\d+)(?=.*\bcode=[\w-]+)/.test(location.hash)) location.replace('/sign-in/' + location.hash)
