# Security

Signoff AI runs Claude Code on your machine and shows its work in a desktop window. That gives it real power: it opens
terminals, reads your repos, runs git and, when you ask it to, edits a few of your config files. This page says how
that power is kept in check, and where the limits are. It describes version 1.1.0.

- Reviews, with every finding, its fix and what is still open: [docs/security-audit.md](docs/security-audit.md)
- Hard guard rules (enforced in code): `src/main/security-rules.ts`, `src/main/security.ts`,
  `src/main/developer-mode.ts`, tested in `src/main/__tests__/security-rules.test.ts` and
  `src/main/__tests__/developer-mode.test.ts`
- Licences of the packages in the app: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)

## Guard rules in short

1. The window shows only the app's own page: no navigating away, no new windows, no web views. A sealed frame inside it (an add-on's, a live visual's) cannot leave its own page.
2. The main process answers only that page.
3. The window is sandboxed, isolated, without Node.
4. Links leave the app only for https, http and mailto.
5. The window gets no OS permissions except writing to the clipboard.
6. The app never starts Claude with a permission-skipping flag or mode. A Claude terminal opened from the window may
   only name its conversation; it cannot add other flags.
7. Links from outside (`signoff://`, and the older `decision-ide://`) only fill the chat box; they never run anything.
8. Your data folder is readable by you only.
9. When Claude Code asks for permission, the request is shown in the app. Anything that sends data outside
   (messages, tickets, pushes, PRs) is then approved one at a time, never "for this chat". See the limits below.
10. Commands run only in folders you trusted. (The app itself reads a folder with git before that: status, diffs.)
11. Release builds: no NODE_OPTIONS, no --inspect, code only from the integrity-checked archive, hardened runtime.
12. Voice input: the microphone is used only by the voice helper, only while 🎤 is on, and speech is recognised on
    the Mac only (a language without an on-device model is refused). The window gets text, never audio.
13. Developer tools are off unless you turn them on. Add-ons with code, their language servers, Customize Signoff
    and building your own copy of the app run code on your Mac, so the main process refuses them while the switch is
    off. The switch is kept outside the board, and only a macOS dialog you answer can change it. An add-on that is
    data only (an editor theme, file icons, a language) runs no code and loads either way.
14. The app removes a worktree only if it made it, git lists it, and nothing would be lost: no uncommitted files, no
    unpushed commits unless you say so, and never files git ignores such as `.env` (dependency and build folders do
    not count). Removing worktrees whose pull request is done is off unless you turn it on.
15. A session cannot answer its own decisions with `signoff answer` or `signoff settle`, except a kind of decision
    you handed to Claude in that session's autonomy. A plan is approved by you only.
16. Your answers are signed by the app. When you answer a decision, submit a review or answer a permission prompt
    in the app, the main process signs it with a key made once for this install. The key file is encrypted through
    the macOS Keychain and never goes into the board or to a session. Before anything acts on an answer (the
    permission hook, `signoff wait`, Plan first), the app checks the signature. A row written by anything else, or
    changed after you answered, reads as not answered. What Claude may settle itself is recorded as Claude's and
    never counts for a plan, an action, an always-ask item or a permission prompt.
17. The app's binary cannot be run as plain Node. The `signoff` command is a small client: it sends the command to
    the running app over a socket in your data folder, and the app does the work. With the app closed, hooks do
    nothing (Claude Code asks in the terminal) and other commands say the app is not running.

On Windows and Linux the rules are the same. Where a rule names the Keychain, Windows uses its own data protection and
Linux the password store (GNOME Keyring or KWallet); a macOS dialog is that system's own. Without a password store on
Linux the app says so, and keeps no sign-in and no signing key.

## Limits you should know

- Windows: `signoff` reaches the app through a named pipe. Its name is random and kept in your data folder. By Windows'
  usual rules other accounts on the PC could open it for reading only, so they cannot send a command; an administrator
  can. The pipe of a running session lets in your account only.
- The Windows installer has no paid certificate, so Windows cannot tell you who made it. Compare the file with the
  published checksum. The Linux packages are not signed either.
- Rule 9 depends on Claude Code asking. In Auto mode, or with allow rules you set in Claude Code yourself, Claude
  Code does not ask for many actions, and the app never sees them. The "always ask" list in a session's autonomy is
  an instruction to Claude, not a block on tool calls.
- "Allow for this chat" covers: the exact command for Bash; files inside the session's folder for file tools (for a
  path outside it: that path only); the same site for web fetches; the whole tool for other tools, MCP tools
  included.
- Rule 16 covers answers and what you allowed each add-on, not everything in the board. A session's autonomy and
  the list of trusted folders are rows the app does not sign yet; a program running as you can still change those.
- Rule 16 starts at the update that brought it: what was already answered then is kept as answered (signed once,
  marked "grandfathered"). If the key cannot be read (you denied the Keychain prompt, or the key file was removed),
  earlier answers read as not answered to a session still waiting on them, and the app tells you at start.
- `signoff answer` from your own terminal now asks you to confirm in the app; with the app closed it records nothing.
- Rule 17: any program running as you can connect to that socket and run `signoff` commands as the app does, for
  example post a card, or have a text file read into one (`--text-file`). It cannot run its own code as the app.
- With developer tools on, an add-on with code runs in its own closed frame, after you allowed it once in a macOS
  dialog. It cannot reach the app's window, your terminals, Claude's permission requests or the network. It can add
  commands, shortcuts, its own side view and lines of text on decision cards (shown under its name), and, only if
  you allowed each: read files in the open folder, see session titles, file paths and card contents, and have the
  app start the language servers named in the dialog. A language server runs outside the frame with your account's
  access. This has not been through an outside review yet, which is why it stays behind the switch.
- The app never opens an add-on's approval dialog by itself. An add-on that waits stays unloaded; the dialog opens
  only when you press Review on it in Settings → Advanced → Extensions & health.
- Language help that ships with the app (Settings → General → Languages) is not behind the developer switch. The app
  knows the usual language server for about thirty languages and installs none of them. It looks for them on your
  PATH only when a file of that language opens, without running anything. It starts one only after you allowed that
  exact program in a macOS dialog: its full path, its arguments and the SHA-256 of the file, signed with the
  install's key like an add-on approval but kept as its own kind. If any of the three changes, it asks again. It
  never starts at launch or in a folder you have not trusted. A language server is an ordinary program: it runs
  outside any sandbox, with your account's access and the app's environment; the hash covers the program file, not
  what that program loads.
- File icons (Seti), the git commit, rebase and ignore colouring, and the colouring for eleven languages VS Code does
  not ship (Kotlin, Elixir, Zig, Vue, Svelte, TOML, GraphQL, Scala, Haskell, OCaml, Nix) are inside the app as data. No
  code of theirs runs, nothing is fetched and nothing is asked.
- So that an add-on's frame has no way out, the app's window (Chromium) resolves no host names and connects to
  nothing but this Mac. The app's own window never used the network. Terminals, Claude, git and language servers
  are separate programs and are not affected. "Check for Updates…" opens your browser, as before.
- The developer switch is a file in your data folder. A program already running as you could write it; that would
  apply at the next start of the app.
- The app is not signed with a Developer ID or notarized yet, and it does not update itself. See INSTALL.md.
- Do not give Signoff AI Full Disk Access, Accessibility or Automation; it does not need them. The app still loads
  libraries without checking who signed them (needed until it is signed with a Developer ID).

## What the app sends and fetches

The released app checks in with its account service: Firebase, run by Google, in the maker's project. A copy built from
source has no account service: no sign-in, and none of this is sent. Claude traffic goes through your own Claude Code.

- **Signing in** happens in your browser, on a page of the maker's Firebase project. The app never sees your password.
  The page hands the sign-in to the app on this Mac only (127.0.0.1), with a one-time code from the app's own link, and
  an email address must be confirmed first. The sign-in is saved in your data folder, encrypted through the macOS
  Keychain.
- **Checking in**, at start and every 6 hours: it sends your email address, the app version and
  the time, and reads whether you may use the app and whether there is a newer version. Three totals a day go along
  (sessions started, cards answered, reviews signed off) unless you turn them off in Settings → General → Account.
- **Feedback** is sent only when you press Send: your words, stars, email address and the app version.
- **Failure reports**, at most 20 a day: the error, where in the app it happened, your system and how often. Quoted text,
  keys, addresses, paths and the names of your folders, branches, tickets and sessions are taken out first; that is
  automatic, so a word it does not know as a name could remain. Settings → General → Account shows each one word for
  word, and turns them off.
- **What the maker can do from there:** stop new sessions and messages, for everyone or for one person, ask for a
  subscription, or require a newer version. Nothing else: no command, file or code can be sent to your app this way,
  and nothing of yours is deleted. Without a connection the last answer holds for 14 days.
- [docs/privacy.md](docs/privacy.md) has the full list and how to have your data removed.

These are the other times the app itself reaches the network, or starts something that does:

| When | What runs |
|---|---|
| A monitor is running (you start one, or hand `after.monitor` to Claude) | `gh` every 2 minutes: pull request state, CI runs, deploy runs |
| Monitors (review request, approval and error checks, set-up), the Story, project-map questions | A background `claude -p` run with your Claude login (uses your plan's tokens) |
| You turned on "Finished work folders" in Settings → Safety | `gh pr list` per worktree, every 6 hours |
| You click an install button in Setup or Settings | The installers for Claude Code, Homebrew, tmux, the git tools and Graphify, in a terminal you can watch |
| You add, remove, sign in to or refresh a tool in Tools | Claude Code's own `claude mcp` commands |
| Developer tools are on and you open Customize Signoff | `git clone`, later `git fetch`, of the app's source (the address in Settings) |
| Developer tools are on and a build of your copy runs | `npm ci` and the build, with your environment |

Sessions do whatever you let Claude do; that is Claude Code's traffic, not the app's.

## What the app changes outside its own folder

Only these, each after the step named:

- Using Signoff from your own terminal (Settings → Claude's toolbox; the change is shown before it is made, with Undo): two hooks in
  `~/.claude/settings.json`, a `signoff` and a `decide` launcher in `~/.local/bin`, a `claude` wrapper in your shell
  file. After the app is moved or renamed, a packaged build points these at its new place on start without asking
  again.
- Sharing one funes for all sessions (asked once in a dialog, or the button in Settings → Claude's toolbox): the `funes` entry in
  `~/.claude.json`, through `claude mcp remove` and `claude mcp add`.
- Tools you add or remove: Claude Code's MCP config, through `claude mcp`.
- Cost and plan use (Settings → Working with Claude, on by default): nothing outside its folder is changed. Each
  session the app starts is given a status line command by a launch flag (`--settings`), for that session only.
  The command sends Claude Code's numbers to the running app, which records them. If `~/.claude/settings.json` has a
  status line command of your own, it runs that command with the same input and shows its output. It reads no other
  settings file: a status line set in a project's `.claude` folder is not run, because it comes with the repo.
- A skill you create in the app: a folder under `.claude/skills`.
- Worktrees and branches for subtasks and team members: next to your repo, under `worktrees/<repo>/`.
- With developer tools on, "Restart to use your build" replaces the app in Applications and keeps the old one in
  `~/Library/Application Support/signoff-backups/`.

## What the app does not do

- It never sees your Claude login: signing in is Claude Code's own step, in your browser.
- It does not keep tool credentials. A key you type when adding a tool is handed to `claude mcp add` and not stored
  by the app; tools already set up are listed with their credentials masked.
- It never records: no audio is stored or sent. Voice input turns speech into text on your Mac and keeps nothing.
- It does not hide secrets for you. A token typed into a chat or a command is stored as typed (see below).

## Your data

Everything is in `~/Library/Application Support/decision-ide/` (macOS), `%APPDATA%\signoff-ai` (Windows) or
`~/.config/signoff-ai/` (Linux), readable by you only:

- `board.db`: decisions, reviews with their diffs, permission requests with the full tool input, messages, settings,
  and a search index of your chats.
- `transcripts/`: a copy of each conversation, kept until you delete them (Settings → Safety → Saved conversations). Claude
  Code deletes its own after a while; these stay.
- `attachments/`: images you pasted. `addons/`, `core/`, `core-builds/`: developer tools only.
- Copies of the board made before an upgrade or a reset.
- `signing-key`: the key the app signs your answers with, encrypted through the macOS Keychain. `signoff.sock`: the
  socket the `signoff` command reaches the running app on, there only while the app runs. `cli-input/`: a hook's
  input while its command runs, removed after. `build-seen.json`: when this build was first started.

## Reporting a vulnerability

Please report privately to the maintainer (open a private security advisory on this repository) rather than in a
public issue. Include the version, what you did, and what happened.
