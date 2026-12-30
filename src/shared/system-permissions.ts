// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Everything macOS can ask you because of Signoff AI, in one list: Setup and Settings show it (ide/Permissions.tsx).
// - asks 'after-allow': the app explains it first, and macOS asks only once you press Allow (main/system-permissions.ts).
// - asks 'when-used': macOS decides when, so it is explained here and nowhere else.
// Windows and Linux ask none of these.
export type Permission = { id: string; title: string; asks: 'after-allow' | 'when-used'; reason: string; when: string; without: string }
export const PERMISSIONS: readonly Permission[] = [
  { id: 'folders', title: 'Your project folder', asks: 'when-used',
    reason: 'To show and change the files of the project you opened. The app looks only inside that project.',
    when: 'When you open a project kept in Documents, Desktop, Downloads or on another drive. Also when a Claude session uses a file there.',
    without: 'That project cannot be opened. Projects in other places work without it.' },
  { id: 'notifications', title: 'Notifications', asks: 'after-allow',
    reason: 'To tell you that Claude needs you while you are in another app.',
    when: 'After you press Allow, the first time Claude needs you while you are away.',
    without: 'You see it when you come back to the app. Nothing else changes.' },
  { id: 'voice', title: 'Microphone and speech recognition', asks: 'after-allow',
    reason: 'To turn what you say into text in the chat. It listens only while voice typing is on, and the text is made on this Mac.',
    when: 'After you press Allow, the first time you use the microphone button.',
    without: 'You type instead. Nothing else changes.' },
  { id: 'keychain', title: 'Keychain ("Signoff AI Safe Storage")', asks: 'when-used',
    reason: 'It holds the key that proves an approval came from you and not from a Claude session. The app reads no other password.',
    when: 'At start, most likely after an update. Your Mac password goes to macOS, never to the app. Choose Always Allow to be asked less.',
    without: 'The app works, but your approvals count only until it closes.' }
]

export type AskedFirst = 'notifications' | 'voice'
export const ALLOW_FIRST: Record<AskedFirst, { title: string; text: string }> = {
  notifications: { title: 'Get a notice when Claude needs you?', text: 'Claude needed you while you were in another app. If you allow it, macOS asks you to confirm once. Without it, you see it when you come back here.' },
  voice: { title: 'Use your voice to type?', text: 'If you allow it, macOS asks twice: for the microphone, and for speech recognition. It listens only while voice typing is on, and the text is made on this Mac.' }
}
