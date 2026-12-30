<p align="center">
  <img src="docs/logo.png" width="112" alt="Signoff AI">
</p>

<h1 align="center">Signoff AI</h1>

<p align="center">
  <b>Claude builds. You sign off.</b><br>
  A desktop app over your own Claude Code: Claude does the work, you make the calls.
</p>

<p align="center">
  <a href="https://github.com/harshdigi/signoff-ai/releases"><img alt="Release" src="https://img.shields.io/github/v/release/harshdigi/signoff-ai?include_prereleases&label=release&color=4F46E5"></a>
  <img alt="Platform" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-0D9488">
  <a href="LICENSE.md"><img alt="License" src="https://img.shields.io/badge/license-FSL--1.1--ALv2-6366F1"></a>
  <a href="SECURITY.md"><img alt="Security" src="https://img.shields.io/badge/security-internal%20review-14B8A6"></a>
</p>

<p align="center">
  <img src="docs/screenshots/session-chat.png" alt="A Signoff AI session: Claude's plan, the team in the sidebar, and a decision waiting for you" width="100%">
</p>

---

## Why Signoff AI

Working with an AI coding agent in a terminal means scrolling back to find what it asked, re-reading diffs to see what
changed, and hoping nothing slipped past. Signoff AI turns that into a calm loop:

- **Claude asks, you decide.** Every real question becomes a card with context, options, a recommendation, the code it
  points at, and what a wrong call would cost. One click answers it, and the answer reaches the session.
- **You review, not re-read.** Changes are grouped by ticket, session, commit or today, with a side-by-side diff,
  "Reviewed → Next", and comments that go straight back to Claude.
- **You approve what leaves.** When Claude Code asks for permission, commits, pushes, PRs and messages show as
  drafts you approve one at a time. In Auto mode Claude Code asks less often; [SECURITY.md](SECURITY.md) says what
  that means.

It runs your own installed Claude Code with your own login. No API keys. The released app is
free and asks you to sign in, in your browser; it sends your email, the app version and three totals a day, never your
code, prompts or file names ([privacy](docs/privacy.md)). A copy you build yourself has no sign-in and sends nothing.
[SECURITY.md](SECURITY.md) lists every other time the app uses the network.

## A tour

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/decisions.png" alt="All decisions"></td>
    <td width="50%"><img src="docs/screenshots/review-diff.png" alt="Reviewing a diff"></td>
  </tr>
  <tr>
    <td><b>Decisions.</b> Everything waiting on you in one place: actions to approve (with the exact commit message),
    reviews from the team, and questions you sent to product.</td>
    <td><b>Review.</b> Walk the files of a ticket with Prev / Next and mark each reviewed. Select lines to comment;
    the comment and Claude's reply show by the code and in the chat.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/search.png" alt="Search"></td>
    <td width="50%"><img src="docs/screenshots/workflows.png" alt="Team setups"></td>
  </tr>
  <tr>
    <td><b>Search.</b> One box for file names, code, decisions, reviews and chats. Results open read-only at the line.</td>
    <td><b>Teams.</b> Split a task across implementers on their own branches, with a reviewer checking each piece.
    The app explains each setup and helps you pick one.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/test-plan.png" alt="Test plan"></td>
    <td width="50%"></td>
  </tr>
  <tr>
    <td><b>Test plan.</b> Cases drafted with Claude, verified with evidence, and the specs changed in the ticket with a
    one-click run and a report.</td>
    <td></td>
  </tr>
</table>

## Ways to use it

**Work a ticket on your own.** Open your repo, start a session, paste the ticket. Claude plans, asks what the ticket
leaves open as decisions, and builds. You answer cards, review the diff, approve the commit.

**Run a team on a bigger ticket.** Start the lead with a team setup (or ask Claude to propose one). It splits the work;
you approve the split; each implementer gets its own worktree and branch; a reviewer reads every finished piece; the
lead merges them one at a time after asking you.

**Review someone's (or something's) work.** Pick a session and the **Ticket**, **Session**, **Today**, **Commit** or
**Uncommitted** scope. Hover any code reference in a reply (`ChargeOrder#call`, `gift_card.rb:8`) to see the code;
click to open it.

**Keep docs of how your code works.** Let Claude write flow docs for your project: each claim tied to a `file:line`.
Every session reads them before changing code, and is told which docs a change may have made wrong.

**Park a product question.** Mark a decision "Open for product" with what you need. It stops blocking you, the
session keeps working, and **Copy for product** gives you a clean list to paste into Slack or Jira.

**See it, not only read it.** Ask Claude to explain a flow or compare options and the reply can carry a card the
app draws: boxes and arrows with what is live, new or changed, a code walkthrough, a chart, a change map. Click a part
for its details and the code it points at; comment on it and Claude answers. **Visualize** under a reply asks for one.
Tables sort and chart themselves, at no extra cost.

**Read and edit code in the app.** The Files view opens any file with VS Code's colouring and file icons, Cmd+click
goes to a definition, and **Settings → General → Languages** turns on the language servers you already have installed
for smarter help. The app installs nothing and asks before it starts a program.

**Use it with Claude in your terminal.** Turn on **Settings → Terminal integration** and `claude` sessions you start
in a terminal show up in the app too. Decisions, reviews and approvals work the same.

## Looks

**Settings → Look** changes how the app is decorated: colours, fonts, corners, spacing. It ships five looks
(**Sign Here**, the default, plus **Ledger**, **Terminal Green**, **Blossom** and **Graphite Mono**), and you can
make your own with **Duplicate & edit**.

- A look is one small JSON file with no code in it, so a look from someone else is safe to try.
- Share one with **Export…** / **Import…**, or **Copy as text** / **Paste a look** in a chat. Nothing uses the network.
- The app keeps the keys: a look that would make an approval card, Approve or Decline hard to read is refused, with
  the failing pairs listed. Every status keeps its icon and word in every look.

The format, the list of what a look may set, and the contrast rule are in [docs/looks.md](docs/looks.md).

## How it works

```mermaid
flowchart LR
    You([You]) -- answer, review, approve --> App[Signoff AI]
    App -- starts and talks to --> CC[Your Claude Code]
    CC -- "signoff post / wait / propose" --> App
    CC -- edits --> Repo[(Your repo<br/>and worktrees)]
    App -- diffs, search, docs --> Repo
```

Claude Code sessions run in Signoff's own session host, or in tmux (Settings → General → Where sessions run), so the same
session works from the app and from a terminal. They talk to the app
through the `signoff` command (decisions, reviews, test plans, team splits), which the app puts on their path.

## Install

| System | How |
|---|---|
| **macOS** 13 or newer | The command below, or the `.dmg` |
| **Windows** 10 (1809) or 11 | `signoff-ai-setup.exe`. Windows warns once: **More info → Run anyway** |
| **Linux**, Intel or ARM | `.deb` for Ubuntu and Debian, AppImage for the others |

[Every step, for your system](https://signoff-ai.web.app/install/). All files are under
[Releases](https://github.com/harshdigi/signoff-ai/releases), with their SHA-256 list.

On a Mac:

1. In Terminal:

   ```bash
   curl -fsSL https://signoff-ai.web.app/install.sh | bash
   ```

   It downloads the latest release, checks it against the published SHA-256 and puts it in Applications, without your
   password. Run it again to update. [Read the script](firebase/site/install.sh).
2. Or download the `.dmg` from [Releases](https://github.com/harshdigi/signoff-ai/releases). macOS then stops the first
   launch, because the app is not notarized: [what to press, with pictures](https://signoff-ai.web.app/install/).
3. The Setup screen checks Claude Code, sign-in and git (and tmux, if you chose it) and installs what is missing.

You need a Claude plan that includes Claude Code (Pro, Max, Team or Enterprise).
More in [INSTALL.md](INSTALL.md), and in the [documentation](https://signoff-ai.web.app/docs/).

## Build from source

```bash
npm ci
npm test
npm run dist:mac:friends    # dist/signoff-ai-<version>.dmg
npm run build:win           # the Windows installer; on macOS or Linux it needs mingw-w64
npm run build:linux         # .deb and AppImage, on Linux
npm run dev                 # run in development
```

## Security

Sandboxed window, hardened runtime, Electron fuses set, and outward actions that Claude Code asks about approved by
you one at a time. Add-ons and other developer tools are off unless you turn them on. The reviews so far are
internal, not an independent audit, and the app is not signed with a Developer ID yet. Read
[SECURITY.md](SECURITY.md) for the rules and their limits, the [security reviews](docs/security-audit.md), and the
[third-party notices](THIRD-PARTY-NOTICES.md). The [SBOM](sbom/README.md) lists the 1.0.0 components and is due an
update.

## License

[Functional Source License 1.1, Apache 2.0 Future License](LICENSE.md) (FSL-1.1-ALv2). You can read, use, change
and share the code for any purpose except offering a competing product or service. Each release becomes Apache 2.0
two years after it is published.

<p align="center">Written by <a href="https://github.com/harshdigi">harshdigi</a></p>
