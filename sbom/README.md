# Software bill of materials (SBOM)

CycloneDX 1.5 JSON for Signoff AI 1.1.0, written by `npm run sbom` on 30 December 2026 (IST).

| File | What it lists |
|---|---|
| `app.cdx.json` | What may ship in the app: 392 packages plus Electron (with the Chromium, Node.js and V8 it embeds) |
| `full.cdx.json` | Every package in the project, development and build tools included (964) |

## How they are made

- `full.cdx.json`: `npm sbom`, from `package-lock.json`.
- `app.cdx.json`: the packages named in [THIRD-PARTY-NOTICES.md](../THIRD-PARTY-NOTICES.md), with their entries from the
  full list. `npm test` fails when that file is out of date. A package listed may not end up in the app, but none
  that ships is left out.
- jschardet (LGPL-2.1+) is listed because the editor depends on it. Its code is not in the app: the build replaces it
  with the app's own stub.
- Electron 44.5.1 carries Chromium 152.0.7977.130, Node.js 24.21.0 and V8 15.2.124.28. After an Electron update the
  script stops until those three are written in by hand.
- The app's own programs (`signoff`, the session host, the Mac speech helper) link only what the system brings.

The lists kept here for 1.0.8 were wrong: they still named the editor packages it no longer used, and left out the ones
added since. They were not made again when the packages changed.
