// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Linux keeps secrets in GNOME Keyring or KWallet. Electron picks one by the desktop's name and, on a desktop it does
// not know (Sway, Hyprland, i3), uses none even when a keyring runs. There it is told to use the keyring.
// - Still none running: encryption is not available, and nothing is written unencrypted (signer.ts, access-keeper.ts).
// - KDE and the desktops Electron knows keep its own choice; so does --password-store given on the command line.
const KNOWN = ['gnome', 'unity', 'cinnamon', 'deepin', 'pantheon', 'xfce', 'ukui', 'kde', 'lxqt']
export function passwordStoreFor(platform: NodeJS.Platform, desktop: string | undefined): 'gnome-libsecret' | null {
  if (platform !== 'linux') return null
  const names = (desktop ?? '').toLowerCase().split(':')
  return names.some((n) => KNOWN.some((k) => n.includes(k))) ? null : 'gnome-libsecret'
}
export const noKeyStore = (platform: NodeJS.Platform): string => platform === 'linux'
  ? 'no password store is running; install and unlock GNOME Keyring or KWallet, then restart the app'
  : 'the system keychain is not available'
