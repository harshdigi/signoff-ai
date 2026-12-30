# Installing Signoff AI (macOS)

Signoff AI is a desktop app on top of Claude Code. You chat with Claude, review its changes file by file,
and answer its decisions in one window instead of a terminal.

## What you need

- A Mac with macOS 13 or newer (Apple Silicon or Intel).
- A Claude plan that includes Claude Code: Pro, Max, Team, Enterprise, or a Console account. The free plan does not.
- About 550 MB of disk space (the download is 235 MB).

You do not need to install Claude Code, Node or anything else first. The app sets that up.

## Install

In Terminal:

```bash
curl -fsSL https://signoff-ai.web.app/install.sh | bash
```

It downloads the latest release, checks it against the published SHA-256 and puts it in Applications, without your
password. macOS does not stop an app installed this way, so you can skip the next section. Run it again to update.

Or in the browser: download the `.dmg` from [Releases](https://github.com/harshdigi/signoff-ai/releases), open it, drag
**Signoff AI** onto **Applications**, and eject the disk image.

## First launch after a browser download ("Open Anyway")

The app is not signed with a Developer ID or notarized yet, so macOS blocks it the first time and cannot tell you
who built it. Use only a download from the Releases page above.

1. Open **Signoff AI** from Applications. macOS says it cannot verify the app. Click **Done** (or **Cancel**).
2. Open **System Settings → Privacy & Security**.
3. Scroll down to the message about Signoff AI and click **Open Anyway**. Confirm with your password or Touch ID.
4. Open the app again and click **Open**.

After that it opens normally. On macOS 14 and older you can instead right-click the app and choose **Open**.

## Setup inside the app

On first start a short Setup screen checks four things. Each has a button:

1. **Claude Code**: installs it with Claude Code's official installer, fetched from `claude.ai` (you can watch it in
   the terminal panel).
2. **Sign in**: Claude Code's own sign-in opens in your browser. The app never sees your login.
3. **git**: on a Mac this installs the macOS Command Line Tools if git is missing.
4. **tmux**: only if you set Settings → General → Where sessions run to tmux. Otherwise there is nothing to install: sessions
   run in a small program that comes with the app. Installs it with Homebrew; if you have no Homebrew, it installs that
   first (it asks for your Mac password in the terminal panel).

Then click **Open Folder…** and pick a project. The app asks once whether you trust that folder
(Claude can run code from it).

If funes is set up in your Claude Code, the app asks once whether to share one funes for all its sessions. Saying
yes changes the `funes` entry in `~/.claude.json`; "Keep one per session" changes nothing.

Add-ons, Customize Signoff and building your own copy of the app are developer tools. They are off. Turn them on in
Settings → General only for code you wrote or have read; macOS asks you to confirm.

## Where your data lives

The app's own data stays on your Mac: `~/Library/Application Support/decision-ide/`. That includes a copy of each
conversation, kept until you delete them in Settings → Safety.

Your Claude Code login stays in Claude Code's own files; the app never sees it. The app changes Claude Code's
settings only when you ask:

- **Use Signoff from your own terminal** (Settings → Claude's toolbox): two hooks in `~/.claude/settings.json`, a `signoff` launcher in `~/.local/bin`
  and a `claude` wrapper in your shell file. The change is shown first, and Undo puts everything back.
- **Sharing funes** (asked once, see above): the `funes` entry in `~/.claude.json`.
- **Tools** you add or remove in the app: through Claude Code's own `claude mcp` commands.

What the app sends over the network, and when, is listed in [SECURITY.md](SECURITY.md).

## Updating

There is no auto-update yet. To update:

1. Quit Signoff AI (⌘Q). Sessions it started end; their conversations stay saved and resume when you open them.
2. Download the latest `.dmg` (same command as above), open it and drag **Signoff AI** onto **Applications**. Choose **Replace**.
3. Open the app. If macOS asks again for access to a folder such as Documents, click **Allow**.

Your data is kept: it lives outside the app (above), and replacing the app does not touch it.
When a new version also updates the board's format, the app first saves a copy next to it
(`board.db.bak-v<old version>-<time>`; the newest three are kept), then updates it.

## Uninstall

1. If "Use Signoff from your own terminal" is on: Settings → Claude's toolbox → Undo. Otherwise its hooks, the launcher and the
   `claude` wrapper stay behind and point at an app that is gone.
2. If funes is shared: Settings → Claude's toolbox → Memory tool → "One per session again". Otherwise the `funes` entry in `~/.claude.json`
   keeps pointing at a script inside the app's data folder.
3. Drag **Signoff AI** from Applications to the Trash.
4. To remove its data too: delete `~/Library/Application Support/decision-ide/`. If you used "Restart to use your
   build" (developer tools), also delete `~/Library/Application Support/signoff-backups/`.

## If something goes wrong

- **"Claude Code not found" after installing it**: click **Check again** on the Setup screen. If it still fails,
  quit and reopen the app.
- **A chat says it could not start claude, or that tmux is not installed**: open the command palette (⇧⌘P) → **Setup** and check all four items are green.
- **Terminal tabs stay blank**: quit and reopen the app; if it persists, send the person who shared the app a screenshot.
