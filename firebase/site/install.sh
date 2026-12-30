#!/bin/bash
# Installs or updates Signoff AI on a Mac:  curl -fsSL https://signoff-ai.web.app/install.sh | bash
# - Downloads the latest release from GitHub and checks it against the published SHA-256 before opening it.
# - Copies the app to Applications (your own Applications folder when that one is not yours to change). Never uses sudo.
# - An older copy is put back if anything fails. Your sessions, decisions and settings live elsewhere and are not touched.
# SPDX-License-Identifier: FSL-1.1-ALv2
set -euo pipefail

REPO=https://github.com/harshdigi/signoff-ai
FROM="${SIGNOFF_FROM:-$REPO/releases/latest/download}" # another place to download from, for tests
APP="Signoff AI.app"
WORK="" MOUNTED="" OLD="" TARGET=""

say() { printf '%s\n' "$*"; }
stop() { printf '\nSignoff AI was not installed: %s\n' "$*" >&2; exit 1; }

clean_up() {
  if [ -n "$OLD" ] && [ -d "$OLD" ]; then rm -rf "$TARGET"; mv "$OLD" "$TARGET"; fi
  [ -z "$MOUNTED" ] || hdiutil detach -quiet "$MOUNTED" 2>/dev/null || true
  [ -z "$WORK" ] || rm -rf "$WORK"
}

is_running() { pgrep -f "$TARGET/Contents/MacOS/" >/dev/null 2>&1; }

# Everything is in one function, called on the last line: a download cut short runs nothing.
main() {
  case "$(uname -s)" in
    Darwin) ;;
    Linux) stop "this command is for the Mac. For Linux, see https://signoff-ai.web.app/install/#linux" ;;
    *) stop "this command is for the Mac. For Windows, see https://signoff-ai.web.app/install/#windows" ;;
  esac
  [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 13 ] || stop "it needs macOS 13 or newer; this is $(sw_vers -productVersion)."

  local dir="${SIGNOFF_INSTALL_DIR:-/Applications}"
  if [ ! -w "$dir" ]; then dir="$HOME/Applications"; mkdir -p "$dir"; fi
  TARGET="$dir/$APP"
  WORK="$(mktemp -d)"
  trap clean_up EXIT

  say "Downloading Signoff AI (about 230 MB)..."
  curl -fL --progress-bar -o "$WORK/signoff-ai.dmg" "$FROM/signoff-ai.dmg" || stop "the download failed. Check your connection and run the command again."
  curl -fsSL -o "$WORK/sums" "$FROM/SHA256SUMS.txt" || stop "the checksum could not be downloaded, so the app was not opened."

  local want got
  want="$(awk '$2 == "signoff-ai.dmg" { print $1 }' "$WORK/sums")"
  got="$(shasum -a 256 "$WORK/signoff-ai.dmg" | awk '{ print $1 }')"
  [ -n "$want" ] || stop "the release has no checksum for signoff-ai.dmg."
  [ "$want" = "$got" ] || stop "the download does not match its published checksum. Do not use it; run the command again."
  say "Checksum matches."

  mkdir "$WORK/disk"
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$WORK/disk" "$WORK/signoff-ai.dmg" || stop "the disk image could not be opened."
  MOUNTED="$WORK/disk"
  codesign --verify --deep --strict "$WORK/disk/$APP" 2>/dev/null || stop "the app in the disk image is damaged."

  if is_running; then
    say "Signoff AI is open. Quitting it... (its conversations are kept; open them again afterwards)"
    osascript -e 'tell application id "io.github.harshdigi.signoffai" to quit' >/dev/null 2>&1 || true
    local waited=0
    while is_running; do
      [ "$waited" -lt 60 ] || stop "Signoff AI is still open. Quit it, then run the command again."
      sleep 1; waited=$((waited + 1))
    done
  fi

  # Copied next to its place first, so the swap itself takes a moment and cannot leave half an app.
  local new="$dir/.signoff-ai-new-$$"
  ditto "$WORK/disk/$APP" "$new" || { rm -rf "$new"; stop "it could not be copied to $dir."; }
  if [ -d "$TARGET" ]; then OLD="$WORK/old.app"; mv "$TARGET" "$OLD"; fi
  mv "$new" "$TARGET" || { rm -rf "$new"; stop "it could not be put in $dir."; }
  local before="$OLD"; OLD=""
  [ -z "$before" ] || rm -rf "$before"

  say ""
  say "Installed Signoff AI $(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$TARGET/Contents/Info.plist") in $dir."
  say "To update later, run the same command. To remove it: https://signoff-ai.web.app/install/#remove"
  [ -n "${SIGNOFF_NO_OPEN:-}" ] || open "$TARGET"
}

main "$@"
