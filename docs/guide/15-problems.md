# When something goes wrong

## macOS will not open the app

This happens after a browser download, because the app is not registered with Apple yet. [Here is what to press](/install/#browser).

## Windows says it protected your PC

The app has no paid certificate yet. [Here is what to press](/install/#windows).

## macOS asks for a permission

Nothing is asked before it is needed. **Settings → General → Permissions** lists each one, why, and what you lose without it.

| macOS asks for | Why | If you say no |
|---|---|---|
| A folder, such as Documents | The project you opened is kept there | That project cannot be opened |
| Notifications | To tell you Claude needs you. The app explains it first | You see it when you come back |
| Microphone and speech | Typing with your voice. The app explains it first | You type instead |
| Keychain | It holds the key that signs your approvals. Most likely after an update | Approvals count only until the app closes |

If macOS asks for a folder and you did not open a project there, press **Don't Allow**.

## A chat does not start

1. Press ⇧⌘P (Ctrl+Shift+P on Windows and Linux) and type **Check setup**. All items should be green.
2. In a terminal, type `claude`. If that does not work either, sign in to Claude Code there first.
3. Quit Signoff AI and open it again. Your conversations are saved.

## "Claude Code not found"

Press **Check again** on the Setup screen. If it stays, quit the app and open it again.

## Claude waits and nothing happens

Look in **Needs you**. A card may be waiting in another session.

## A session is stuck

Press **Resume** next to it. The conversation goes on where it stopped.

## Tell me about it

**Help → Send Feedback** in the app reaches me directly. You can also [open an issue](https://github.com/harshdigi/signoff-ai/issues). Leave out code and passwords.

## Claude asks too much, or too little

Change it for this session with the **Claude asks** button at the top right. [What each choice does](/docs/asking/)

## The chat is slow or forgets things

The bar above the chat shows how full Claude's memory of this conversation is. Press **Fresh chat** to go on in a new one with a summary.

## Update or remove the app

Both are in the [install guide](/install/#update).
