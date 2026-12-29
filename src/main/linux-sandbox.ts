// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Linux: the AppImage's launcher adds --no-sandbox by itself where the system does not let a normal program make a
// sandbox (Ubuntu 24.04 and newer do not, unless a profile allows it). The window would then run unprotected and
// nobody would know. So it is asked, at every start; Quit is the default.
// - The .deb installs the profile, so it runs protected there.
export const SANDBOX_OFF = {
  message: 'Signoff AI would run without its sandbox',
  detail: 'The sandbox keeps what the window shows, such as pages Claude writes, away from your files. This system does not let the AppImage use it.\n\nInstall the .deb package instead: it sets up the permission it needs. Or open the app without the sandbox this time.',
  buttons: ['Quit', 'Open without the sandbox']
}
export const sandboxOff = (platform: NodeJS.Platform, packaged: boolean, hasSwitch: (name: string) => boolean): boolean =>
  platform === 'linux' && packaged && hasSwitch('no-sandbox')
