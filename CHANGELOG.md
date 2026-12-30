# Changelog

## 1.1.0, second new build (30 December 2026, late evening IST)

Fixes for the first minutes on a new Mac. The downloads of 1.1.0 were replaced again; the version number is the same.

### Fixed
- **Open Folder… and Sign in answer at once on a Mac whose terminal profile starts slowly.** They waited until the login shell had
  started, for as long as that took. The app now waits 5 seconds at most before it starts Claude or git, and picks up the shell's
  PATH when it comes.
- **The first screen says what it waits for.** While the app looks for Claude Code and git, a line says so. If your shell answers
  late, Setup checks again by itself.
- **Claude no longer searches your whole home folder on a Mac.** Such a search made macOS ask about Desktop, Documents, Music and
  more, in the app's name. Claude now looks inside the project, and asks you for the folder when something is not there. A
  folder you name in the chat can be searched. A script that walks folders in its own way is not caught.
- **Choosing which flow docs to write** opens in a box. With many flows, the list ran off the side of the window with its buttons.

## 1.1.0, new build (30 December 2026, about 9 pm IST)

A calmer first start. The downloads of 1.1.0 were replaced with this build; the version number is the same. People who already use the app keep their settings.

### New
- **Claude works on its own from the first session, and asks before a push or a pull request.** This is the new choice "Before a
  push or pull request" under "Claude asks", and what a new install starts with, in Claude Code's Auto mode. Where Auto
  mode is not available, the chat says so and Claude asks before each step.
- **Flow docs are written in the background.** No session, no terminal and no cards: one line shows how far it is, with Stop,
  and asks once which flows to write. Claude can only read the open project while it writes them.
- **Every permission is explained first.** Setup and Settings → General → Permissions list what macOS can ask, why, and what you
  lose without it. Notifications and the microphone are asked for only after you press Allow.
- **Claude suggests a team when the work calls for it.** It judges each piece of work itself and offers a setup such as Feature or
  Bug fix once, with the reason and the cost. Nothing starts unless you say yes, and small work is never interrupted.
- **One command removes the app from a Mac**, with its data and its changes to Claude Code. It shows everything first and waits
  until you type `remove`: https://signoff-ai.web.app/install/#remove
- **Claude Code's first questions** have their own step in Setup, so the first chat starts without them.

### Better
- A clear request starts at once. Claude talks first only when it can mean different things. The card for what "done" means is
  kept for factory jobs, teams, tickets from an issue, and when you ask for it.
- Claude starts and restarts in the folder open in the app, also when a session works in another one.
- Each project has its own flow docs. One project's docs are no longer used in another.
- The app looks only inside the project you open, never in Music, Documents or other personal folders. Opening your whole
  home folder asks for one project instead.
- The app no longer asks about sharing funes when it starts. The choice is in Settings → Claude's toolbox.

### Fixed
- **Claude's own summary of a long chat** no longer shows as a message from you, and no longer counts as your answer.
- **Buttons that did nothing at first start.** A folder question from macOS could hold the whole app until it was answered.
- **The folder box could open behind the app** on macOS. It is now a window of its own, in front.
- On a Mac without Apple's developer tools, Setup's check for git opened Apple's install window by itself.

## 1.1.0 (30 December 2026, IST)

Signoff AI now runs on macOS, Windows and Linux, from the same code and in the same version.

### New
- **Windows.** Signoff AI installs on Windows 10 (1809 or newer) and 11. Sessions run in Signoff's own host and go on when
  the app closes. The installer has no paid certificate yet, so Windows asks once. Not on Windows yet: voice input,
  Shortcuts links, one shared funes, Signoff from your own terminal, tmux, and Claude Code installed with npm.
- **Linux.** Signoff AI comes as a `.deb` and an AppImage, for Intel and ARM (Ubuntu 22.04, Debian 12 or newer).
  Shortcuts use Ctrl. Voice input, Siri and building your own copy stay on macOS. With no password store (GNOME Keyring or KWallet) the app says so and keeps no sign-in or signing key.
  Where the system blocks the AppImage's sandbox, the app asks before it opens without one; the `.deb` keeps it.
- **Signoff's own session host, now the default.** New sessions run in a small program that comes with the app instead of
  tmux: nothing to install, faster typing and screen updates, a crash can only touch one session, and a session opened in
  Terminal scrolls, selects and copies as usual, with no status bar. Running sessions stay where they are. tmux is still
  there: Settings → General → Where sessions run.
- **It learns what you do not need to be asked.** After you approve the same kind of go-ahead (commit, push, a build on this
  computer) 10 times in a row in a project, the app offers to stop asking for it there. Settings → Working with Claude →
  Stopped asking lists them, with "Ask me again". Deploys, merges, deletes, messages, money and secrets always ask.
- **The maker hears about crashes.** When the app crashes, a window freezes or a chat cannot start, a short report goes out:
  the error, where in the app it happened, your system and how often. Never your code, prompts, paths or names. Settings →
  General → Account shows each one word for word, and turns them off.
- **A website with documentation**, at https://signoff-ai.web.app: short clips of the app, a sample ticket to sign, an
  honest comparison with a terminal, a step-by-step install guide and sixteen pages of documentation. The page the app
  opens to sign you in moved to /sign-in/; older versions still reach it.
- **The old name goes.** On Windows and Linux the app keeps its data in a folder called `signoff-ai`. What it writes into your
  shell file now says Signoff AI; the older text is found and replaced. On macOS the folder moves in a later version.
- **Tests on macOS, Windows and Linux** run at GitHub for every pull request.

### Better
- Every go-ahead says what kind it is, so Full auto recognises "commit and push" and builds, and asks less.
- Claude can mark a change sensitive only by naming the file and the risk. Your own rules are unchanged.
- The list of parts in the app (`sbom/`) is now written by a script, for all three systems.

### Fixed
- **Quitting with a Terminals tab open** no longer leaves a Claude session running unseen.
- **A large answer to a permission question** was followed by one message too many, and the app logged an error.

### Upgrading from 1.0.8
- Quit the app, install the new version over it, open it. Your data is kept. See [INSTALL.md](INSTALL.md#updating).
- Sessions that run in tmux stay there until they end; new ones use Signoff's own host.

## 1.0.8, as published (29 December 2026, IST)

The 1.0.8 on GitHub came out later than the version below and holds more than it.

### New
- **Sign-in.** The app asks you to sign in. It sends your email address and three totals a day; the totals have an off
  switch. [docs/privacy.md](docs/privacy.md) lists it.
- **Simple layout** with Needs you, and a first-run walkthrough. View → Pro layout brings the old one back.
- **Visuals in chat.** Claude can describe a small block in a reply and the app draws it as a card: a flow, a code
  walkthrough, a comparison, a chart, stats, a timeline, steps, a change map, a callout or a mermaid diagram. Click
  any part for its details and its `file:line` references, which the app checks against the code. Comment on a part
  or ask Claude about it; the comment reaches the session like a review comment. **Expand**, **Show source** and
  **Copy** are on every card. Plan cards and flow docs draw the same blocks.
- **Free upgrades to ordinary replies**, with no extra tokens: tables sort on a header click and offer **Show as
  chart**, task lists show progress, file references become chips, and an ASCII box drawing gets **Redraw as a
  visual**.
- **Visualize** and **Make it interactive (slower)** under a longer reply. Both only put a request in the chat box.
  There is no setting: Claude is told when a visual helps and what each kind costs.
- **Live visuals.** When you ask for one, Claude writes a small interactive page, shown in a sealed frame: scripts
  only, no network, no access to the app, your files or other frames. It works with developer tools off.
- **File icons are built in.** The Files tree and tabs show Seti icons with no add-on. Settings → Look turns them off.
- **Languages.** Settings → General → Languages lists 32 languages. Go to definition, hover and error marks come
  from a language server already installed on your Mac; the app installs nothing and shows the install command for
  the ones that are missing. Opening a file of a language whose server is installed shows one bar in the editor:
  **Turn on**, **Not now** or **Never for** that language. Turning one on asks once in a system dialog, and the OK
  is tied to that program's path, arguments and file hash: a changed program is asked about again.
- **File types.** The same page sets which language a file ending or file name opens as.
- **More colouring.** Kotlin, Elixir, Zig, Vue, Svelte, TOML, GraphQL, Scala, Haskell, OCaml and Nix are coloured, as
  are commit messages, rebase lists and ignore files. Terraform is not: its grammar's licence is outside the ones the
  app takes.
- **Feedback.** Settings → General → Feedback and Help → Send Feedback: suggest an improvement, report a problem or review
  the app with stars. The app asks in one quiet line, after 20 answers or sign-offs on 3 different days.
- **Update notifications.** A macOS notification when a new version is out, and again the day before a version stops
  working. Only when the window is not in front.

### Better
- One sign-off for a whole change, with Undo on answers.
- Live session status, with one-click Resume for a session that crashed or got stuck.
- **No add-on dialogs at launch.** Add-ons waiting for your OK show one quiet line with **Review**. The dialog is
  shorter, with the technical details behind **Details…**.
- The three add-ons that used to provide icons, git colouring and language servers show **Now built into Signoff
  AI**, are no longer loaded, and can be removed.

### Upgrading
- The board moves to a newer store version on first start. The app saves a copy of the board next to it before
  upgrading.
- Language servers no longer need developer tools. Each one still needs your OK.

### Fixed
- **The "In the terminal" card closes once it is answered**, also while the approved command keeps the screen busy, and
  it folds to one line. A click counts only for the question and command the card shows.

## 1.0.8 (3 November 2026, IST)

### New
- **Background view** (left bar). Everything the app runs, grouped: Claude sessions with the tools they start,
  terminals, tools, the app itself, and leftovers from earlier runs (only these can be stopped). Also lists every
  timer, how often it runs and whether it pauses while the window is hidden.
- **Memory per session.** Memory is the number Activity Monitor shows, compressed memory included. Each session row
  lists its tools by memory and has **Suspend**: Claude and its tools stop, the conversation stays, and sending a
  message resumes it.
- **Idle sessions suspend themselves.** A session with nothing to do for 20 minutes is suspended to free memory
  (Settings → Idle sessions; 0 = never). Never while a turn or shell command runs, while it is open on screen, or with
  unsent text in its input box. A session whose tools grew past 1 GB is suspended after 5 minutes.
- **One shared funes.** Background view → funes → Share one funes: one funes serves every session while the app is
  open, instead of one per session. Outside the app each session still runs its own. One per session again puts your
  entry back exactly.
- **Monitor tab.** Watch cards with "+ New watch", Check now, Extend and Describe; a watch can follow a change with no
  pull request, such as a merchant config change.
- **Reads-only team roles.** A role marked "Reads only (no worktree)" needs no git repo and gets no branch, so an
  oncall team of investigators can start from any folder. `signoff team propose --reads-only <role>`.

### Better
- **Battery and speed.** Background checks pause while the window is hidden. git runs when files change, not on a
  2-second timer. Long chats load their last 400 events, and transcripts are read once instead of on every request.
- **Files changed** diffs from the base the branch last left; `signoff register --base <ref>` sets it by hand.
- Menus open upward when there is no room below, and never run off the window.

### Fixed
- A nested session can be moved back to the top level ("Move to top level" is first in the ⤷ menu), and the top-level
  drop strip no longer cancels the drag.

### Upgrading from 1.0.7
- Quit the app, replace it in Applications, open it. Your data is kept. See [INSTALL.md](INSTALL.md#updating).
- The board moves from format v24 to v27 (review requests, watches without a pull request, a base per session). A copy
  of the board is saved first; nothing is removed.
- Quitting the app stops the sessions it started, as before; each resumes when you open it.

## 1.0.7 (20 October 2026, IST)

### New
- **Close ticket.** A ticket from Start ticket can be closed from its page: its plan and subtask sessions stop and
  move to Show removed; branches and worktrees stay. Reopen brings the ticket and its sessions back.
- **Delete removed sessions for good.** Each row under Show removed has Delete, and there is Delete all. Both ask
  once. It deletes the session, its chat and the decisions and reviews it posted; Claude Code's own transcript stays.
- **`signoff register --cwd <folder>`** moves a session to a repo or worktree, so a team lead that started in a parent
  folder can start its team. The move survives restarts while the folder is inside where Claude runs.

### Fixed
- Clicking Start twice on a team split no longer starts every session twice. The button shows "Starting…" meanwhile.
- A removed session is no longer started again by the app.

### Upgrading from 1.0.6
- Quit the app, replace it in Applications, open it. Your data is kept. See [INSTALL.md](INSTALL.md#updating).
- The board gains one column for closed tickets (board format v24). A copy of the board is saved first; nothing is
  removed.
- Sessions started before the update learn `register --cwd` once they restart.

## 1.0.6 (19 October 2026, IST)

### New
- **Autonomy per session.** The settings icon on the session tab bar sets how much Claude decides on its own: Ask as
  you go, Plan first then run, Full auto, or your own mix, with a "Claude | Ask me" switch per kind of decision.
  The default for new sessions is in Settings. Merges, pushes to main, deletes, production, money, secrets and
  messages to people always ask. Autonomy only applies while the Claude Code session is in Auto mode; the panel
  says when it is paused. The current mode shows in grey above the Send button.
- **Ship monitor.** From Ship: once a PR's CI is green, a "PR is up for review" message is drafted for the people
  and apps you choose (sent only if you opt in). After merge it watches the deploy to production and checks for new
  errors; on an incident it prepares a fire-fighting session with a rollback and fix plan, and ships nothing itself.
- **Story tab.** A ticket's decisions as one diagram: the question, the chosen way and the rejected options, with a
  short numbered "why" list. Update has Claude write the short text; approvals and reviews are only counted.
- **Attach any file** in the chat: the paperclip button, or drop or paste a file. Files on disk go to Claude as
  their path, with no copy and no size limit; pasted screenshots are saved as before.
- **Drag and drop sessions** in the sidebar to nest or move them.

### Fixed
- The session row's Move menu is visible again instead of being cut off by the sidebar.

### Upgrading from 1.0.5
- Quit the app, replace it in Applications, open it. Your data is kept. See [INSTALL.md](INSTALL.md#updating).
- The board gains tables and columns for the ship monitor, autonomy and stories (board format v23). A copy of the
  board is saved first; nothing is removed.
- Sessions started before the update learn the new `signoff autonomy`, `plan` and `monitor` commands once they restart.

## 1.0.5 (16 October 2026, IST)

### New
- **Tools: live check.** A refresh button next to ＋ checks every MCP server with `claude mcp list` and shows when it
  was checked. Rows say "not checked yet" until then, instead of an old saved status.
- **Nest a session under another.** ⤷ "Move under…" on a session row, or `signoff register --parent <id>` from a
  session. "Move to top level" undoes it.

### Better
- **Files changed** also lists repos a session changed through shell commands (patch, git apply, cp, git commit),
  not only files changed with Claude's Edit and Write tools.
- **Faster with very long chats.** Files changed no longer re-reads the whole transcript every few seconds, and the
  end of each Claude turn no longer reads it whole. On a 113 MB transcript this removed a freeze of about a second.

### Fixed
- A folded session row's child count is now a grey badge; orange means only "waiting on you".

### Upgrading from 1.0.4
- Quit the app, replace it in Applications, open it. Your data is kept; the board format does not change.

## 1.0.4 (15 October 2026, IST)

### Fixed
- A session no longer disappears from the Sessions list when `signoff register` runs from another folder: register
  keeps the folder the session was recorded in.

### Upgrading from 1.0.3
- Quit the app, replace it in Applications, open it. Your data is kept; the board format does not change.

## 1.0.3 (14 October 2026, IST)

### New
- **Review questions reach Claude:** a question you ask on a review file, and the result when you submit, now go
  to the session that posted the review and wake it.
- **One open review per change:** when Claude proposes again on the same ticket, its older open review closes as
  "replaced". Files whose diff is unchanged from one you accepted stay accepted.
- **Dismiss** on open review cards closes a review without submitting it. Sessions can withdraw their own stale
  review with `signoff withdraw --review R-n --reason "..."`.

### Fixed
- Top-bar menus (Run, Review, Skills, Folder) no longer close when you move the mouse onto them. The ⋯ menu on
  decision cards now closes on a click outside or Escape.
- Permission prompts that can no longer be answered from the app (older than the 10-minute hook timeout) drop out
  of the Decisions badge and the session counts.
- `signoff withdraw --ticket K --id R-n` closes the review R-n instead of failing with "no decision".

### Upgrading from 1.0.2
- Quit the app, replace it in Applications, open it. Your data is kept. See [INSTALL.md](INSTALL.md#updating).
- The board's review tables are rebuilt to allow the new "replaced" and "dismissed" states (board format v21). A
  copy of the board is saved first; nothing is removed.
- Sessions started before the update learn the new review commands once they restart.

## 1.0.2 (14 October 2026, IST)

### New
- **Voice input** in the chat: hold the mic (or ⌥Space) to talk, slide up to lock. Send or Enter stops the mic and
  sends. Apple's on-device speech only: audio never leaves the Mac. Language and auto-send in Settings.
- **Terminal menus in the chat:** when Claude Code waits on a menu, the chat shows its options as buttons instead of
  "Claude is working".
- **Decisions settled in the chat close on the board:** at the end of a turn the session is asked once to settle or
  withdraw decisions you already answered in the chat. Switch in Settings, on by default.
- **Mode, model and effort** in the composer are dropdowns that show the real values.

### Better
- New top bar (folder, branch, session, search) and left bar (icons, one header style, sessions and tickets in one
  list, two quiet lines per row). No gap in full screen.
- Tools: connected servers first, the rest folded. Run: grouped per repo.
- Chat: one folded steps row per turn, live while Claude works.
- Session page: the terminal starts from its tab; diffs open inside Files changed; files grouped per folder.
- Decision and review cards redesigned: question first, whole options clickable, evidence folded. Review files are
  folded; per file Accept, Ask for changes, Question or Drop.
- Permission prompts say your Claude session is asking, not Signoff AI.

### Fixed
- A review with several files showed as one file.

### Upgrading from 1.0.1
- Quit the app, replace it in Applications, open it. Your data is kept. See [INSTALL.md](INSTALL.md#updating).
- The board gets one new, empty column (`sessions.effort`); a copy of the board is saved first.
- The first time you use the mic, macOS asks for Microphone and Speech Recognition access.

## 1.0.1 (13 October 2026, IST)

### New
- **Later** on a decision: set it aside without losing it. It leaves "Waiting on you", shows under Decisions → Later
  and in the sidebar, and its session stops waiting for it. **Bring back** returns it.
- **Reopen** a dismissed decision from History.
- **Default mode for new chats** in Settings (Manual, Accept edits, Plan or Auto). Manual unless you change it.
- **Fold "Waiting on you"** in the chat; the count stays visible.

### Better
- Answers under "Ask about this" come as short points instead of one block.
- Code is coloured like the editor everywhere it is shown: chat, plans, flow docs, evidence on decision cards, review
  diffs, approvals, comments and hover previews.

### Safety
- Before a new version updates the board's format, the app saves a copy of the board next to it
  (`board.db.bak-v<old version>-<time>`, newest three kept). A fresh install makes none.

### Upgrading from 1.0.0
- Quit the app, replace it in Applications, open it. Your data is kept. See [INSTALL.md](INSTALL.md#updating).
- The board gets one new, empty column (`decisions.later_at`); nothing is removed.

## 1.0.0 (13 October 2026, IST)

First public pre-release.
