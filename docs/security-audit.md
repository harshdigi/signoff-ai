# Signoff AI security and privacy audit

- **Date:** 13 October 2026 (IST)
- **Version audited:** 1.0.0 (source and the packaged macOS app)
- **Auditor:** an internal review, done with Claude acting as a senior application-security reviewer. This is **not** an independent third-party audit.
- **Method:** manual code review of every main-process entry point, a dependency audit (`npm audit`), Electron configuration review, inspection of the packaged app, and checks run on the real build.
- **Status of this document:** sections 2 and 3 are the 1.0.0 audit as it was done. The app has grown since (monitors, the shared funes, add-ons, language servers, a private copy of the app, file saving). A second internal review on 24 December 2026 covered version 1.0.8; its findings and what was done about them are in section 10. Statements in sections 1, 4, 5, 7 and 9 were corrected on that date so they hold for 1.0.8 with the SIGNOFF-60 safety changes. The checks "verified on the build" in section 3 were made on the 1.0.0 build and were not repeated.

## 1. What Signoff AI is, and where the risk sits

Signoff AI is an Electron desktop app over the user's own Claude Code. Claude does the work. The user answers decisions and reviews changes. The app:

- starts `claude` in terminals (tmux, or its own session host, whose sockets only the user can open) inside folders the user has trusted;
- reads git repositories in the open folder (diffs, file search, code previews);
- keeps its own data locally (`~/Library/Application Support/decision-ide`);
- when the user turns on Terminal integration, edits the user's files (`~/.claude/settings.json`, the shell rc file, `~/.local/bin/decide` and `~/.local/bin/signoff`), with a backup and an Undo;
- when the user agrees to share funes, changes the `funes` entry in `~/.claude.json` through `claude mcp`;
- with developer tools on (off by default), loads the user's add-ons into the window, starts the language servers they name, and can build and swap in a private copy of the app.
- for every user (added 29 December 2026, SIGNOFF-63), can start a language server that is already installed on the Mac, for the language of an open file, after the user allowed that exact program in a macOS dialog (`src/main/language-servers.ts`). This is not behind developer tools.

The released app checks in with an account service since SIGNOFF-68 (sign-in, access, a newer version, three totals a day); a copy built from source does not. There is no crash reporter. It also does reach the network in the cases listed in [SECURITY.md](../SECURITY.md) ("What the app sends and fetches"): `gh` for monitors and for the opt-in worktree clean-up, background `claude -p` runs, installers the user clicks, `claude mcp` commands, and `git` and `npm` for the private copy. Claude traffic goes through the user's own Claude Code and login. The app never sees the Claude login.

**Trust boundaries**

| Boundary | Untrusted input that crosses it |
|---|---|
| Window (renderer) → main process | Anything shown in the window: Claude's replies (Markdown), file contents in review, docs, PR text |
| Outside → app | `decision-ide://` links from websites and other apps |
| Repo → app | File names, file contents, task commands (package.json, Procfile, `.vscode/tasks.json`) |
| App → user's machine | Terminals, git commands, edits to the user's config files |

## 2. Summary

| Severity | Found | Fixed | Accepted (documented) |
|---|---|---|---|
| High | 2 | 2 | 0 |
| Medium | 5 | 4 | 1 |
| Low | 5 | 3 | 2 |

The two High findings were both about the window being able to leave the app's own page while keeping the app's bridge to the main process. Both are fixed and covered by tests.

## 3. Findings

### H1. The window could navigate away from the app (fixed)

- **What:** links in rendered Markdown, such as Claude's replies and docs, are real `<a href>` links. The app handled links that open *new* windows (`setWindowOpenHandler`). Nothing stopped a plain click from navigating the window itself (`will-navigate`).
- **Impact:** a remote page loaded in the window would still get the preload bridge (`window.api`). Through that bridge it could start terminals and read repo files. In effect, a malicious link in a reply could get code running on the user's Mac.
- **Fix:** `hardenWindow()` in `src/main/security.ts`:
  - blocks every navigation and redirect away from the app's page;
  - blocks embedded web views;
  - sends allowed links to the browser.
- **Test:** `isAppUrl` in `src/main/__tests__/security-rules.test.ts`.

### H2. The main process accepted messages from any page (fixed)

- **What:** about 106 `ipcMain` handlers took messages without checking which page sent them.
- **Impact:** together with H1, any page loaded in the window could call any handler.
- **Fix:** `guardIpc()` wraps `ipcMain.handle` and `ipcMain.on` once, before any handler is registered. Each message must come from the app's own page, which is `out/renderer` in a build or the dev server while developing. Anything else is refused and logged.
- **Verified:** a launch of the packaged app shows its own calls passing the guard.

### M1. The renderer sandbox was off (fixed)

- **What:** `sandbox: false`.
- **Fix:** `sandbox: true`, with `contextIsolation: true`, `nodeIntegration: false` and `webSecurity: true` set explicitly. The preload uses only `contextBridge` and `ipcRenderer`, so it works sandboxed.
- **Verified:** the packaged app launches and its preload API works.

### M2. External links opened with any scheme (fixed)

- **What:** links went straight to `shell.openExternal`, so `file:`, `smb:` or app handler schemes could open local files or start programs.
- **Fix:** `openExternalSafely()` allows only `https`, `http` and `mailto`. Everything else is dropped and logged. This applies to every `openExternal` call in the main process.
- **Test:** `externalAllowed`.

### M3. Deep links could run a pinned skill without asking (fixed)

- **What:** `decision-ide://run?skill=…` from any website sent a pinned skill to Claude immediately.
- **Fix:** links from outside now only fill the chat box, and a notice says what the link asked for. The user presses Send. `ask` links already only filled the box.

### M4. Hardening missing from the macOS build (fixed)

- **What:**
  - all Electron fuses were at their defaults: `NODE_OPTIONS` honoured, `--inspect` honoured, code loadable from outside the archive, no archive integrity check;
  - hardened runtime was off;
  - the entitlements allowed `DYLD_*` library injection.
- **Fix** (`electron-builder.yml`, `build/entitlements.mac.plist`):
  - turned off: the `NODE_OPTIONS` and `--inspect` fuses;
  - turned on: `onlyLoadAppFromAsar`, `enableEmbeddedAsarIntegrityValidation`, cookie encryption, and the hardened runtime;
  - removed the `allow-dyld-environment-variables` entitlement.
- **Verified on the build:**
  - fuses read back as set;
  - the signature shows `adhoc,runtime`;
  - `NODE_OPTIONS` is ignored;
  - the app and the CLI both run.

### M5. RunAsNode remains on (accepted, with a planned fix)

Update, 28 December 2026 (SIGNOFF-61): fixed another way. RunAsNode is off. `signoff` is a small native client
(`native/cli/signoff-cli.c`) of a socket the running app serves (`src/main/cli-server.ts`); the commands run as the
app's own utility process. See section 10, H7. The text below is the state before that.

- **What:** the `signoff` CLI (old name `decide`), which Claude sessions call, runs as plain Node through the app's own binary (`ELECTRON_RUN_AS_NODE`). So do every Claude Code hook, the permission tool, the Terminal integration launcher and the add-on check.
- **Impact:** with this fuse on, a program already running as the user can run any JavaScript through the app's binary, including with a Node debugger. Checked: the `--inspect` fuse doesn't apply in this mode. That code would inherit macOS permissions the user granted Signoff AI, such as access to Documents and, since voice input was added, the microphone.
- **Why accepted for now:** an attacker needs code execution on the Mac already, and turning the fuse off would break the CLI.
- **Mitigation:** don't grant Signoff AI Full Disk Access, Accessibility or Automation. It doesn't need them.
- **Planned fix:** ship `signoff` as its own small Node binary (for example a Node single-executable app), then turn RunAsNode off.

### L1. A vulnerable library in the shipped window code (fixed)

- **What:** the Monaco editor ships its **own embedded copy** of DOMPurify 3.4.15 (`monaco-editor/esm/vs/base/browser/dompurify/dompurify.js`), with two advisories: GHSA-p98j-92pf-mc4p and GHSA-6688-9rhm-gjv2 (DOM XSS in `IN_PLACE` mode).
- **Correction:** a first fix pinned the npm `dompurify` package with an `overrides` entry. Building the SBOM showed that this changed nothing in the app, because Monaco doesn't use the npm package.
- **Fix:** a build rule in `electron.vite.config.ts` (`patchedDompurify`) points Monaco's one import of its embedded copy at the npm package, which is pinned to 3.4.17 as a direct dependency.
- **Verified:** the built window code reports `DOMPurify.version = "3.4.17"`, and no copy of 3.4.15 remains.
- **Update (SIGNOFF-59 step 4):** `monaco-editor` is now `@codingame/monaco-vscode-editor-api`, which imports the npm `dompurify` package itself (pinned to 3.4.17 by `overrides`), so the `patchedDompurify` rule was removed. Re-check the built window code for `DOMPurify.version` after each upgrade.
- **Exploitability before the fix:** Monaco never uses `IN_PLACE` mode, and the window's Content Security Policy blocks inline and remote scripts. This was defence in depth.

### L2. Database file mode 644 (fixed)

- **What:** `board.db` was created `rw-r--r--` inside a `rwx------` folder. Other users already couldn't reach it, because the folder blocks them.
- **Fix:** `lockDataDir()` sets the folder to 700 and the database files to 600 at every start.

### L3. Claude launch flags weren't checked (fixed)

- **What:** the permission mode came from a stored value.
- **Fix:** `checkClaudeArgs()` refuses to start `claude` with `--dangerously-skip-permissions`, `--allow-dangerously-skip-permissions` or any permission mode other than `default`, `acceptEdits`, `plan` and `auto`. It applies both to sessions the app starts and to terminals the window opens.

### L4. Build-tool advisories (accepted)

- **What:** 8 moderate advisories, all in one chain: `electron-builder` → `@electron/get` → `global-agent` → `roarr` → `sprintf-js` (GHSA-hp3w-g68c-fv3c, a denial of service through format precision).
- **Why accepted:** this runs only on the build machine, for proxy support while downloading Electron. Nothing in the chain ships in the app, and no fixed `sprintf-js` exists (the newest, 1.1.3, is affected).

### L5. Data at rest is not encrypted (accepted)

- **What:** decisions, chat indexes and attachments sit in plain SQLite and files under the data folder. That folder is readable by the user only.
- **Why accepted:** this matches Claude Code itself, which keeps transcripts in plain files under `~/.claude`. Full-disk encryption (FileVault) covers a lost device.
- **Advice:** don't paste secrets into chats. If one is pasted, it is stored in Claude Code's transcript and in this index.

## 4. Areas reviewed and found sound

| Area | What is in place |
|---|---|
| Content Security Policy | `default-src 'self'`, with no remote connections; `base-uri`, `form-action` and `object-src` are `'none'`. Scripts: `'self'`, `'wasm-unsafe-eval'` (the editor's grammar engine) and the `signoff-addon:` scheme, which the main process serves for add-ons only while developer tools are on. Under a host no add-on can have (`visuals.live`), the same scheme also serves live visuals, with developer tools on or off: a page a session wrote, sent with a header that allows no source but the page's own inline code and `data:` images, shown in a frame sandboxed to scripts only, with no permissions and no calls to the main process (`src/main/visual-live.ts`). A frame on this scheme, an add-on's or a live visual's, keeps the one page it was made with: the main process refuses any navigation of it before a request is made (`isSealedFrameLeaving` in `src/main/security-rules.ts`), so a live visual cannot send its frame to an add-on's address. Inline styles are allowed only because the editor needs them. |
| HTML rendering | No `rehype-raw` or `eval` in the window code. Markdown renders without raw HTML. One `dangerouslySetInnerHTML`, in `src/renderer/src/ide/CodeBlock.tsx`, for code the editor coloured; the editor escapes the code first. |
| Terminals the window can open | Only `claude` or the user's login shell (`src/main/ipc-terminals.ts`). For `claude` the window may only name the conversation (`--session-id` or `--resume`); shell arguments and environment are the main process's own. This is the app's purpose: the window is trusted, and H1 and H2 keep it the app's own page. With developer tools on, add-on code is part of that page (section 10, C1). |
| Shell commands built from repo data | Spec file names are quoted with single-quote escaping (`src/main/testing.ts`, `src/main/integration.ts`). Most git calls use `execFile` or `spawn` with argument arrays, not shell strings. |
| File reads | Code preview and search read only inside the open folder's repos and their worktrees. Paths are resolved with `realpath` and must stay under the root, so symlinks can't escape. Files over 2 MB and binary files are refused. Evidence snippets read only inside the session's folder. |
| Running repo tasks | Only in folders the user explicitly trusted, and only when the user clicks. The command is shown first. |
| Outward actions | When Claude Code asks for permission, tool calls that send something outside (messages, tickets, `git push`, PRs) are shown as an editable draft and approved one at a time. "Allow for this chat" never covers them (`src/shared/outward.ts`). Limits: in Auto mode, or with the user's own allow rules, Claude Code does not ask and the app never sees the call; the test for "outside" is a word list and misses some tools. |
| MCP credentials | The window never receives them; configured servers are listed with credentials masked. |
| Edits to the user's files | Terminal integration, when turned on: a backup before each change, marker blocks so only the app's own lines are touched, and an Undo. The app refuses to overwrite a `signoff` or `decide` launcher it didn't write. Also, each on the user's own action: the `funes` entry (asked first), MCP servers added or removed in Tools, skills created in the app, worktrees for subtasks and team members. |
| Microphone (added after 1.0.1) | Voice input runs a small native helper (`native/speech/main.swift`) only while the user has 🎤 on. It uses the Mac's own speech recognition with `requiresOnDeviceRecognition`, so audio stays on the Mac; a language without an on-device model is refused rather than sent off the Mac. The helper prints text only; the window never gets audio or a browser microphone permission. macOS asks before first use (usage texts in `electron-builder.yml`, entitlement `device.audio-input`). |
| Network | The released app checks in with its account service (`src/main/access-service.ts`): SECURITY.md lists every field. Not yet reviewed by a second person, and the database rules have not been run against Firebase. Its other network use is listed in SECURITY.md: `gh` for monitors and the opt-in worktree clean-up, background `claude -p` runs, installers the user clicks, `claude mcp`, and `git` and `npm` for the private copy (developer tools). |
| Packaged contents | No databases, transcripts, `.env` files, keys, logs, or paths from the build machine (checked by unpacking the dmg). |

## 5. Hard guard rules now in force

These are enforced by code, not by instructions to Claude. The source is `src/main/security-rules.ts` and `src/main/security.ts`; the tests are in `src/main/__tests__/security-rules.test.ts`.

1. The window shows only the app's own page: no navigation, redirects, new windows or web views. A sealed frame inside it (an add-on's, a live visual's) cannot leave the page it was made with.
2. The main process answers only the app's own page. Every message from elsewhere is refused.
3. The window is sandboxed, with context isolation and no Node access.
4. Links leave the app only for `https`, `http` and `mailto`.
5. The window gets no OS permissions except writing to the clipboard: no camera, microphone, location, notifications or screen capture.
6. The app never starts `claude` with a permission-skipping flag or mode (both `--flag value` and `--flag=value` are checked), and a `claude` terminal opened from the window may only name its conversation.
7. Links from outside (`decision-ide://`) never run anything. They only fill the chat box.
8. The data folder is readable by the user only (700, database files 600).
9. Outward actions that reach the app (Claude Code asked for permission) need the user's approval, one at a time. Calls Claude Code allows by itself (Auto mode, the user's allow rules) never reach the app.
10. Commands run only in folders the user trusted. The app's own git reads (status, diff, search) run before that.
11. Packaged builds: no `NODE_OPTIONS`, no `--inspect` in app mode, code only from the integrity-checked archive, hardened runtime, no library injection.
12. Voice input (added after the audit): the microphone only through the voice helper, only while 🎤 is on, recognition on the Mac only. The window's permission rule (5) is unchanged.
13. Developer tools (added 24 December 2026): add-ons, their language servers, Customize Signoff and the private copy are refused by the main process unless the user turned the switch on in a macOS dialog (`src/main/developer-mode.ts`).
14. Worktrees (added 24 December 2026): removed only when the app made them, git lists them, and they hold no uncommitted, unpushed or git-ignored files outside dependency and build folders; the clean-up of done worktrees is off unless turned on (`src/main/app-worktrees.ts`, `src/main/workspace.ts`).
15. Self-answers (added 24 December 2026): `signoff answer` and `signoff settle` are refused inside a Claude session unless the session's autonomy hands that kind of decision to Claude; never for a plan (`src/cli/decide.ts`).

## 6. Dependencies

`npm audit`, 13 October 2026:

| Group | Result |
|---|---|
| Libraries the app needs at run time (`better-sqlite3`, `node-pty`, `@electron-toolkit/*`) | 0 known vulnerabilities |
| Bundled window code (React, Monaco and others) | 0 known vulnerabilities after routing Monaco's embedded DOMPurify to 3.4.17 (L1) |
| Build tools | 8 moderate advisories, one chain, build machine only (L4) |
| Electron | 44.5.1 |

Reproduce: `npm ci && npm audit && npm audit --omit=dev`.

The full component list, with versions, hashes and licenses, is in the SBOM: [`sbom/`](../sbom/README.md) (CycloneDX 1.5).

Since then the editor packages changed (the `@codingame/monaco-vscode-*` set, `elkjs`, `@xyflow/react` and others). `npm audit` was not run again for 1.0.8, and `sbom/app.cdx.json` still lists the 1.0.0 components. Both need redoing before a release. The licences of what ships now are in [THIRD-PARTY-NOTICES.md](../THIRD-PARTY-NOTICES.md), which is generated and checked by `npm test`.

## 7. Privacy

- **What the app stores:** decisions, sessions, reviews with their diffs, permission requests with the full tool input, test plans, comments, image attachments you paste, a search index of your chats, and a copy of each conversation (kept until you delete them in Settings; Claude Code removes its own after a while). Everything is local, in `~/Library/Application Support/decision-ide/`. Nothing is redacted: a secret typed into a chat or a command is stored as typed.
- **What it reads:** your open folder's git repos, Claude Code's own transcripts (to show the chat), `~/.claude.json` (the tools you set up, shown with credentials masked), and your flow docs folder if you set one.
- **What leaves your Mac:** the released app's check-in with its account service, and nothing in a copy built from source. The app's own network use is listed in SECURITY.md. Whatever Claude Code sends is governed by your Claude plan.
- **Removal:** see "Uninstall" in INSTALL.md: undo Terminal integration and un-share funes first, then delete the app and that folder.

## 8. Verifying this yourself

```bash
npm ci
npm audit && npm audit --omit=dev
npm test                                   # includes the security-rules tests
npm run dist:mac:friends                   # builds dist/signoff-ai-<version>.dmg
npx @electron/fuses read --app "dist/mac-universal/Signoff AI.app"
codesign -dvv "dist/mac-universal/Signoff AI.app"   # flags: adhoc,runtime
```

## 9. Open items

- **M5:** ship `signoff` as its own binary, then turn RunAsNode off. Not done in SIGNOFF-60: the CLI, the hooks, the permission tool, the Terminal integration launcher written into the user's home, the Shortcuts command and the add-on check all start the app binary with `ELECTRON_RUN_AS_NODE`, and the CLI loads `better-sqlite3` built for Electron. A separate Node needs its own build of that module for both CPU types, its own signature, and a migration for launchers already written.
- **Signing:** sign with a Developer ID and notarize before any wider release, and publish a checksum with each download. Then `disable-library-validation` can go too.
- **Third-party review:** an independent penetration test before selling the app.
- The open findings of the second review are listed in section 10.

## 10. Second internal review, 24 December 2026 (version 1.0.8)

A static read of the main process, the preload, the CLI and the add-on parts of the window. The app was not run. This is again an internal review, not an independent audit.

| # | Finding | State in this code |
|---|---|---|
| C1 | Add-ons run in the app's own page with the whole bridge; one that asks for no permission loads without approval | **Fixed in code, not yet reviewed or run in the installed app** (SIGNOFF-61). Each code add-on runs in its own sandboxed frame (`sandbox="allow-scripts"`, its own process, a policy that allows only its own folder and no connection) and reaches the app only through messages the page checks (`src/renderer/src/addons/frame-protocol.ts`, `frame-broker.ts`). File reads and language servers are decided in the main process against the approval (`src/main/addon-broker.ts`). Every code add-on needs "Allow" once in a macOS dialog; approvals are signed with the install's key (`src/main/addon-approvals.ts`). Session titles, file paths and card contents need the `board.read` permission. A real-Electron test runs a hostile add-on (`src/main/__tests__/addon-sandbox-frame.test.ts`). Code add-ons stay behind the developer switch until this is reviewed (`CODE_ADDONS_NEED_DEVELOPER_TOOLS`). **Still open:** what an allowed add-on can show (text on cards under its own name, anything in its own side view); a visible side view can take the keyboard after a click. |
| H1 | No Developer ID, no notarization, no published checksum | **Open.** |
| H2 | The private copy builds and swaps the app from local state | **Contained.** Behind the developer switch; a build request left while it is off is dropped. With it on, the finding stands. |
| H3 | A chat message could be typed into a Claude Code dialog and Enter pressed | **Fixed.** Nothing is typed and Enter is not pressed while a choice is on screen. Limit: it relies on the app recognising the dialog. |
| H4 | Worktrees were removed automatically, chosen by path, without a check for git-ignored files | **Fixed.** Opt-in; the app records the worktrees it makes and requires git to list them; ignored files outside dependency and build folders keep a worktree, also on "remove anyway". Worktrees from before the record count while a session from before it points at them. |
| H5 | Answers and approvals are rows any local program can write; a session could answer its own decisions | **Fixed for answers** (SIGNOFF-61). The main process signs each answer made in the app (decisions, submitted reviews, permission answers) with an HMAC key kept in a Keychain-encrypted file, and checks it before the permission hook, `signoff wait` or Plan first act on it (`src/main/signer.ts`, `src/shared/proof.ts`). A forged or changed row reads as not answered; a forged permission answer is put back to waiting. `signoff answer` from a terminal is confirmed in a dialog. Answers from before the update are signed once. Add-on approvals are signed the same way (`src/main/addon-approvals.ts`). **Still open:** autonomy settings, trusted folders and other settings are unsigned rows; a program that removes the key file and rolls the board back to the old schema can have rows signed at the next start. |
| H6 | "Allow for this chat" covered the whole tool | **Partly fixed.** File tools: the session's folder. Web fetch: the same site. `git -C dir push` counts as outward. Other tools, MCP included, are still covered whole, and the outward word list is unchanged. |
| H7 | RunAsNode on, library validation off, microphone entitlement | **RunAsNode fixed** (SIGNOFF-61): the fuse is off. The CLI, every hook, Terminal integration and the Shortcuts command go through `signoff-cli`, a client of the running app's socket; the commands run as the app's utility process. Any local program can still ask the app to run `signoff` commands, which is far less than running its own code. Add-on syntax checks use the user's own Node, and are skipped when there is none. `disable-library-validation` stays until a Developer ID signs the app (its own native modules need it). Not run in a packaged build yet. |
| M1 | Written guarantees did not match the code | **Fixed** in SECURITY.md, INSTALL.md, README.md and this document. |
| M2 | The page loads from `file://` with extra file privileges | **Open.** |
| M3 | Settings accepted any key from the window | **Partly fixed.** The source of the private copy refuses git transport helpers; the funes command must be a list of words and cannot be set from the window. Other keys are not checked per caller. |
| M4 | The funes entry was changed on start without asking | **Fixed.** Asked once; nothing is changed before the answer. |
| M5 | git runs in a folder before the user trusts it | **Fixed** (SIGNOFF-61). No git runs in the open folder, or anywhere inside it, until it is trusted: lists and searches answer empty, the 60 s poll skips it, and an action on a file says "trust this folder first" (`gitAllowed` in `src/main/workspace.ts`). A session's own folder outside the open folder is not gated. |
| M6 | Unattended runs can post a message or start a session | **Fixed for the opt-in** (SIGNOFF-61). Both are per watch and off for a new one: the review request (read again when CI passes) and fire fighting on an incident. Watches from before keep what they did and show the box ticked. Not done: the PR title still reaches the prompt unquoted. |
| M7 | No secret redaction; conversation copies kept without an end date | **Partly fixed.** Copies: a new install keeps a copy 90 days after its conversation last changed; an install that already had copies keeps them until a time is picked in Settings (Saved conversations). Old copies are deleted when the app starts. In the chat, a tool's output and its command line mask obvious secrets (tokens with a known prefix, key blocks, a password inside an address, a quoted value given to a password or key name); a click shows one value. Display only: the stored conversation, its copies, the chat search index, approval cards and stored approval inputs are not masked. A secret with no known shape is not found. No single "delete all my data" action yet. |
| M8 | Language-server approval is a text match, not bound to the program file | **Fixed in code** (SIGNOFF-61), behind the developer switch. The approval holds the program's absolute path, its arguments, the SHA-256 of the program file and the add-on's content hash; all four are checked again at every start and the approved path is what runs (`src/main/addon-approvals.ts`, `src/main/lsp-host.ts`). Relative commands and shells are refused in addon.json. **Still open:** the server gets the app's whole environment; the hash covers the program file, not what it loads; a short gap between the check and the start. **Since SIGNOFF-63** the app's own language servers (a fixed list in `src/shared/language-servers.ts`, no add-on involved) use the same binding: absolute path, arguments and SHA-256 of the program file, checked again at every start, approved only in a macOS dialog and signed under their own kind `language-server` (`src/main/language-servers.ts`, store version 41). They are **not** behind the developer switch, so the three open points now apply to every user who turns a language on. Not yet reviewed or run in the installed app. |
| M9 | No update channel | **Partly fixed.** "Check for Updates…" (app menu and the command list) opens the releases page in the browser, at a fixed address; the app itself fetches and installs nothing. Automatic updates are not built: they need a Developer ID signature first. What that takes is in docs/release-checklist.md. |
| L1 | CSP lacked `base-uri`, `form-action`, `object-src` | **Fixed.** |
| L2 to L9 | Default menu in production, unchecked ids in a few paths, non-atomic config writes, a folder hash that follows links, the origin URL baked into the build, unpinned installers fetched on click, no crash handling, the 570 s permission wait | **Open**, except L7's notices file, which now exists. |
