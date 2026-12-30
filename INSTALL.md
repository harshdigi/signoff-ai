# Installing Signoff AI

Signoff AI is a desktop app on top of Claude Code. You chat with Claude, review its changes file by file,
and answer its decisions in one window instead of a terminal.

## What you need

- One of these: a Mac with macOS 13 or newer (Apple Silicon or Intel), a PC with Windows 10 (1809 or newer) or 11, or a
  desktop Linux (Intel or ARM).
- A Claude plan that includes Claude Code: Pro, Max, Team, Enterprise, or a Console account. The free plan does not.
- About 550 MB of disk space on a Mac (the download is 235 MB), about 500 MB on Windows and Linux (about 120 MB).

You do not need to install Claude Code, Node or anything else first. The app sets that up.

## Install on Windows

1. Download `signoff-ai-setup.exe` from [Releases](https://github.com/harshdigi/signoff-ai/releases) and open it.
2. The installer has no paid certificate yet, so Windows shows a blue window. Press **More info**, then **Run anyway**.
3. The app starts after the install. Later it is in the Start menu.

Not on Windows yet: voice input, Shortcuts links, one shared funes, Signoff from your own terminal, tmux, and Claude Code
installed with npm (use [Anthropic's installer](https://code.claude.com/docs/en/setup)).

## Install on Linux

- **Ubuntu, Debian**: download the `.deb` for your processor, then `sudo apt install ./signoff-ai-*.deb`.
- **Others**: download the AppImage, `chmod +x` it and open it. You need git.

Not on Linux yet: voice input and Shortcuts links.

## Install on a Mac

In Terminal:

```bash
curl -fsSL https://signoff-ai.web.app/install.sh | bash
```

It downloads the latest release, checks it against the published SHA-256 and puts it in Applications, without your
password. macOS does not stop an app installed this way, so you can skip the next section. Run it again to update.

Or in the browser: download the `.dmg` from [Releases](https://github.com/harshdigi/signoff-ai/releases), open it, drag
**Signoff AI** onto **Applications**, and eject the disk image.

## First launch on a Mac after a browser download ("Open Anyway")

The app is not signed with a Developer ID or notarized yet, so macOS blocks it the first time and cannot tell you
who built it. Use only a download from the Releases page above.

1. Open **Signoff AI** from Applications. macOS says it cannot verify the app. Click **Done** (or **Cancel**).
2. Open **System Settings → Privacy & Security**.
3. Scroll down to the message about Signoff AI and click **Open Anyway**. Confirm with your password or Touch ID.
4. Open the app again and click **Open**.

After that it opens normally. On macOS 14 and older you can instead right-click the app and choose **Open**.

## Setup inside the app

On first start a short Setup screen checks five things. Each has a button:

1. **Claude Code**: installs it with Claude Code's official installer, fetched from `claude.ai` (you can watch it in
   the terminal panel).
2. **Sign in**: Claude Code's own sign-in opens in your browser. The app never sees your login.
3. **Claude Code's first questions**: what it asks the first time it runs, such as its colours, answered once in the
   terminal panel.
4. **git**: on a Mac this installs the macOS Command Line Tools if git is missing.
5. **tmux**: only if you set Settings → General → Where sessions run to tmux. Otherwise there is nothing to install: sessions
   run in a small program that comes with the app. Installs it with Homebrew; if you have no Homebrew, it installs that
   first (it asks for your Mac password in the terminal panel).

Then click **Open Folder…** and pick a project. The app asks once whether you trust that folder
(Claude can run code from it).

The same screen lists what macOS may ask you and why. If funes is set up in your Claude Code, Settings → Claude's toolbox
can share one funes for all sessions. That changes the funes entry in `~/.claude.json`, so it happens only when you choose it.

Add-ons, Customize Signoff and building your own copy of the app are developer tools. They are off. Turn them on in
Settings → General only for code you wrote or have read; the app asks you to confirm.
## Where your data lives

The app's own data stays on your computer: `~/Library/Application Support/decision-ide/` on a Mac (the app's first name),
`%APPDATA%\signoff-ai` on Windows, `~/.config/signoff-ai/` on Linux. That includes a copy of each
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

1. Quit Signoff AI. Sessions it started end; their conversations stay saved and resume when you open them.
2. Install the new version the same way as the first time. From a `.dmg`, drag the app onto **Applications** and choose **Replace**.
3. Open the app. If macOS asks again for access to a folder such as Documents, click **Allow**.

Your data is kept: it lives outside the app (above), and replacing the app does not touch it.
When a new version also updates the board's format, the app first saves a copy next to it
(`board.db.bak-v<old version>-<time>`; the newest three are kept), then updates it.

## Uninstall

**On a Mac**, run this in the Terminal app. It shows everything it will remove, waits until you type `remove`, and does all
the steps below. [Read the script](firebase/site/remove.sh).

```
curl -fsSL https://signoff-ai.web.app/remove.sh | bash
```

To keep your conversations, questions and answers, end it with `| bash -s -- --keep-data`.

**By hand**, or on Windows and Linux:

1. If "Use Signoff from your own terminal" is on: Settings → Claude's toolbox → Undo. Otherwise its hooks, the launcher and the
   `claude` wrapper stay behind and point at an app that is gone.
2. If funes is shared: Settings → Claude's toolbox → Memory tool → "One per session again". Otherwise the `funes` entry in `~/.claude.json`
   keeps pointing at a script inside the app's data folder.
3. Mac: drag **Signoff AI** from Applications to the Trash. Windows: Settings → Apps → Installed apps → **Uninstall**.
   Linux: `sudo apt remove signoff-ai`, or delete the AppImage.
4. To remove its data too: delete the data folder named above. If you used "Restart to use your
   build" (developer tools), also delete `~/Library/Application Support/signoff-backups/`.

## If something goes wrong

- **"Claude Code not found" after installing it**: click **Check again** on the Setup screen. If it still fails,
  quit and reopen the app.
- **A chat says it could not start claude, or that tmux is not installed**: open the command palette (⇧⌘P, or Ctrl+Shift+P) → **Setup** and check all items are green.
- **Terminal tabs stay blank**: quit and reopen the app; if it persists, send the person who shared the app a screenshot.
