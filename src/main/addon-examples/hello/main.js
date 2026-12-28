// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Hello: the example add-on (SIGNOFF-59). Not installed by the app; the tests load it.
// It runs in its own closed frame (SIGNOFF-61): `signoff` is its only way to the app, and `el` below is an element
// of the frame's own document.
// - a ⌘K command that counts greetings in the add-on's own settings;
// - a side view;
// - a file icon for .rb files.
const RUBY = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#cc342d" d="M3 5l5-3 5 3-5 9z"/></svg>'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- plain JS: add-ons need no TypeScript
export function activate(signoff) {
  signoff.commands.register('hello.say', 'Hello: say hello', async () => {
    const n = (signoff.settings.get('greeted') ?? 0) + 1
    await signoff.settings.set('greeted', n)
  })
  signoff.views.registerSide({
    id: 'hello',
    title: 'Hello',
    render(el) {
      el.textContent = `Hello from an add-on. Greeted ${signoff.settings.get('greeted') ?? 0} times.`
      return { dispose() { el.textContent = '' } }
    }
  })
  signoff.fileIcons.register((path, isFolder) => (!isFolder && path.endsWith('.rb') ? { svg: RUBY } : null))
}
