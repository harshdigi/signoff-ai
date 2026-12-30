# Release checklist: signed, notarized, updating

What a public macOS release of Signoff AI needs before it can be called signed, notarized and self-updating.
Written for version 1.1.0 (December 2026). It lists what to change and how to check it. Nothing here is done yet
unless a line says so.

Where things stand in this code:

- The app is ad-hoc signed (`mac.identity: '-'`), not notarized (`mac.notarize: false`), with the hardened runtime on.
- There is no updater. "Check for Updates…" (app menu, and the command list) opens the releases page in the browser.
  The app fetches nothing and installs nothing (`src/main/update-check.ts`).
- The values below are read from `electron-builder.yml` and `build/entitlements.mac.plist` as they were when this
  was written. Read the files again before you act: they change.

Do the steps in this order. Each later step depends on the one before it.

## 0. Every release: three systems, one version

1. The run "Tests on macOS, Windows and Linux" is green for the exact commit you release. A red one stops the release.
2. `npm run sbom` writes the lists of parts for this version, and the changelog names it.
3. Build with `release-access.json` in place, or the app has no sign-in: `npm run dist:mac:friends` on a Mac,
   `npm run build:win` (macOS and Linux need mingw-w64), `npm run build:linux` on Linux. `check-package.mjs` reads every
   packed file back. Keep build logs outside the project folder: a growing one damages the package.
4. Attach these files under these fixed names; the website links to them:
   `signoff-ai.dmg`, `signoff-ai-setup.exe`, `signoff-ai-amd64.deb`, `signoff-ai-arm64.deb`,
   `signoff-ai-x86_64.AppImage`, `signoff-ai-arm64.AppImage`, and `SHA256SUMS.txt` with a line for each.
5. Put the website online after the files are there, not before.

The steps below are only about signing for macOS.

## 1. Developer ID Application certificate

Needs: a paid Apple Developer Program membership. Only the Account Holder can create this certificate type.

- Create a "Developer ID Application" certificate (Apple Developer → Certificates, IDs & Profiles), and install it
  with its private key in the keychain of the Mac that builds.
- Check it is there: `security find-identity -v -p codesigning` lists `Developer ID Application: <name> (<TEAMID>)`.
- Keep the bundle id `io.github.harshdigi.signoffai` (`appId`). A new id makes macOS forget every privacy answer.

Config, in `electron-builder.yml`:

| Key | Now | Change to |
|---|---|---|
| `mac.identity` | `'-'` (ad-hoc) | Remove the key so electron-builder finds the certificate in the keychain, or set it to the certificate's name. In CI use the environment instead: `CSC_LINK` (the .p12) and `CSC_KEY_PASSWORD`, or `CSC_NAME`. |
| `mac.hardenedRuntime` | `true` | Keep `true`. Notarization refuses an app without it. |
| `mac.entitlements`, `mac.entitlementsInherit` | `build/entitlements.mac.plist` | Keep the path; change the file as in step 2. |

Know this about `mac.identity`: not set means "search the keychain, and skip signing when nothing is found". It
does not fall back to ad-hoc. So a build on a Mac without the certificate comes out unsigned without an error.
Step 6 catches that.

## 2. Hardened runtime entitlements review

File: `build/entitlements.mac.plist`. The list is pinned by `src/main/__tests__/build-config.test.ts`; change the
test with the file.

| Key | What it is for | Keep? |
|---|---|---|
| `com.apple.security.cs.allow-jit` | V8 compiles JavaScript at run time. Electron does not start without it. | Keep. |
| `com.apple.security.cs.disable-library-validation` | Lets the app load libraries that are not signed by Apple or by the app's own team. Needed today only because an ad-hoc signature has no team, so the app's own native modules (better-sqlite3, node-pty) would be refused. | Remove once step 1 is done: electron-builder then signs those modules with the same team. See the checks below first. |
| `com.apple.security.device.audio-input` | The microphone, for voice input in the chat. | Keep while voice input ships. Check in a signed build whether the app itself needs it or only the speech helper (`resources/speech/signoff-speech`). |

Before removing `disable-library-validation`, check in a build signed with the Developer ID:

- The app starts, the board loads (better-sqlite3), and a terminal opens (node-pty).
- The `signoff` CLI and a Claude Code hook still work. With `runAsNode` off (step 4) they go through
  `resources/decision-protocol/bin/signoff-cli` to the running app, which runs the command as a utility process
  that loads better-sqlite3 from `app.asar.unpacked`. That client must carry the same signature as the app.
- `codesign -dv --verbose=4 "<app>/Contents/Resources/app.asar.unpacked/node_modules/better-sqlite3/…/better_sqlite3.node"`
  shows the same `TeamIdentifier` as the app.
- Developer tools on: a build of your own copy of the app (`src/main/core-build.ts`) is signed on your Mac, not with
  the Developer ID. Check what it is signed with and whether it still starts.

Already removed: `allow-unsigned-executable-memory` and `allow-dyld-environment-variables`. If a signed build does
not start, put `allow-unsigned-executable-memory` back first, and say why in the file.

Read what a built app really carries: `codesign -d --entitlements - "<app>"`.

## 3. Notarization (notarytool)

Needs: Xcode command line tools (for `xcrun notarytool` and `xcrun stapler`), and credentials for Apple's notary
service. electron-builder runs it through `@electron/notarize`, which uses notarytool.

Config:

| Key | Now | Change to |
|---|---|---|
| `mac.notarize` | `false` | `true` (or remove the key). |

`mac.notarize: true` alone does nothing. One of these sets of environment variables must also be there when
building, or the step is skipped:

1. `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` (an App Store Connect API key; the recommended one).
2. `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.
3. `APPLE_KEYCHAIN`, `APPLE_KEYCHAIN_PROFILE` (a profile saved with `xcrun notarytool store-credentials`).

Never put these in the repo. Keep them in the build Mac's keychain or the CI secret store.

Checks on the built app and disk image:

- `codesign --verify --deep --strict --verbose=2 "<app>"`: valid, satisfies its designated requirement.
- `spctl -a -vvv -t exec "<app>"`: `accepted`, `source=Notarized Developer ID`.
- `xcrun stapler validate "<app>"`: the ticket is stapled, so first launch works offline.
- Download the disk image in a browser on another Mac and open the app. It must open without the "cannot be opened"
  or "move to Trash" dialog. This is the only check that covers what a user does.

## 4. Fuses

Block: `electronFuses` in `electron-builder.yml`. They are written into the Electron binary at package time, before
signing. A change after signing breaks the signature.

Read what a built app really has: `npx @electron/fuses read --app "<app>"`.

| Fuse | Needed for release | Why |
|---|---|---|
| `runAsNode` | **Check the current value in the file.** `false` is the goal. | While `true`, anyone who can start the app's binary with `ELECTRON_RUN_AS_NODE=1` gets a plain Node that runs under the app's signature and its macOS privacy permissions. It is `true` only as long as the `signoff` CLI, the Claude Code hooks, the permission tool and Terminal integration run through the app's binary. If the file says `true`: the release ships with this known gap (finding H7), and say so in SECURITY.md. If it says `false`: check that the CLI, a hook and Terminal integration work in the packaged app, since they need their own way to run. `src/main/__tests__/build-config.test.ts` pins the fuse and the CLI launcher together. |
| `enableNodeOptionsEnvironmentVariable` | `false` | No code injection through `NODE_OPTIONS`. |
| `enableNodeCliInspectArguments` | `false` | No `--inspect` debugger on the packaged app. |
| `enableEmbeddedAsarIntegrityValidation` | `true` | The app archive is checked against a hash in the signed binary. |
| `onlyLoadAppFromAsar` | `true` | App code loads only from that archive. |
| `enableCookieEncryption` | `true` | Cookies on disk are encrypted with a key in the keychain. |
| `loadBrowserProcessSpecificV8Snapshot` | `false` | Not used. |
| `grantFileProtocolExtraPrivileges` | `true` today | The page loads from `file://`. `false` once the page is served from its own scheme (finding M2). |

Know this: archive integrity does not cover `asarUnpack` files (`resources/**`, `out/cli/**`, the native modules).
Those are protected by the code signature only.

## 5. Update feed (electron-updater against GitHub Releases)

Not built. The app has no updater today, on purpose: an updater on an unsigned app cannot work on macOS, and would be
a new network call. Do this only after steps 1 to 4.

What to add:

- `electron-updater` as a dependency, and code in the main process that checks, downloads and installs.
- A `publish` block in `electron-builder.yml`:

  ```yaml
  publish:
    provider: github
    owner: harshdigi
    repo: signoff-ai
    releaseType: release
  ```

- `mac.target` must keep both `dmg` and `zip`. The updater installs from the zip. It is there today; do not remove it.
- With `publish` set, the build also writes `latest-mac.yml`. Upload it, the zip, the zip's `.blockmap` and the disk
  image to the GitHub Release (`electron-builder --publish always` with a `GH_TOKEN`, or by hand).

What it verifies on macOS, and what it does not:

- The updater reads `latest-mac.yml` over HTTPS and checks the downloaded zip against the SHA-512 in it.
- Then macOS's own updater (Squirrel.Mac) checks that the new app's code signature meets the running app's
  requirement: same bundle id, same Developer ID team. An update signed by anyone else is refused.
- An ad-hoc signed app cannot update itself at all. That is why step 1 comes first.
- `latest-mac.yml` itself is not signed. What protects it is HTTPS to GitHub and the security of the GitHub account
  that publishes releases. So: two-factor sign-in on that account, few people who can publish a release, and a
  `GH_TOKEN` that can do nothing else.
- Older versions are not installed unless `allowDowngrade` is switched on. Leave it off.

Decide before building it:

- Ask before downloading, or download silently and ask before restarting. Never restart without asking: sessions run
  inside the app.
- An update must not swap the app while unsaved editor files are open. The quit question (`src/shared/unsaved.ts`)
  already holds a quit; check the updater's "quit and install" goes through it.
- Developer tools on: your own build of the app (`src/main/core-manager.ts`) also swaps the app in place. Decide
  which one wins, and never run both at once.
- It is a network call the app makes by itself. SECURITY.md says today that there is no update check (the lines
  "it does not update itself" and "no update check"). Change those lines in the same release.

## 6. Published SHA-256

For every file a user downloads (disk image, zip):

- `shasum -a 256 dist/*.dmg dist/*.zip > SHA256SUMS`
- Put the values in the release notes, and attach `SHA256SUMS` to the release.
- Say in INSTALL.md how to check: `shasum -a 256 <file>` and compare.

Know what it proves: a checksum on the same page as the download catches a broken or swapped file on a mirror. It
does not help if the release page itself is taken over. The signature and notarization (steps 1 and 3) are what
cover that.

Also check here that the build was really signed (step 1 skips signing silently when the certificate is missing):
`codesign -dv "<app>" 2>&1 | grep -E "Authority|TeamIdentifier"` must show the Developer ID and the team, not
`Signature=adhoc`.

## 7. The config keys, in one place

`electron-builder.yml`:

- `mac.identity`: remove (keychain) or the certificate name. Not `'-'`, not `null`.
- `mac.notarize`: `true`, plus the notary environment variables.
- `mac.hardenedRuntime`: stays `true`.
- `mac.entitlements`, `mac.entitlementsInherit`: stay `build/entitlements.mac.plist`.
- `mac.target`: stays `dmg` and `zip`.
- `publish`: add the `github` block, only when the updater is built.
- `electronFuses.runAsNode`: `false` when the CLI no longer runs through the app's binary.
- `electronFuses.grantFileProtocolExtraPrivileges`: `false` when the page no longer loads from `file://`.
- `electronFuses.*`, the other six: unchanged.

`build/entitlements.mac.plist`:

- Remove `com.apple.security.cs.disable-library-validation` after the checks in step 2.

Other files that must follow:

- `src/main/__tests__/build-config.test.ts`: the pinned fuses and entitlements.
- `SECURITY.md` and `INSTALL.md`: signing, notarization, how updates arrive, the checksum.
- `docs/security-audit.md`, section 10: rows H1, H7 and M9.
