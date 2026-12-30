#!/bin/bash
# Removes Signoff AI and everything it keeps on a Mac:  curl -fsSL https://signoff-ai.web.app/remove.sh | bash
# To keep your conversations, questions and answers:    curl -fsSL https://signoff-ai.web.app/remove.sh | bash -s -- --keep-data
# - Shows what it will remove first, and does nothing until you type "remove". Never uses sudo.
# - Undoes what the app changed for Claude Code before it deletes anything. If that fails, nothing is deleted.
# - Never touched: your projects and their Claude Docs, your branches, Claude Code, its conversations and its login.
# SPDX-License-Identifier: FSL-1.1-ALv2
set -euo pipefail

APP="Signoff AI.app"
IDS="io.github.harshdigi.signoffai ai.signoff.desktop app.decisionide.desktop" # the app's id, and its two earlier ones
MARK_NOW="# Signoff AI terminal integration" MARK_OLD="# Decision IDE terminal integration"

say() { printf '%s\n' "$*"; }
stop() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }

# Programs started from the app itself: the window, its helpers and the hosts that keep sessions running.
app_processes() { pgrep -f "^$APP_PATH/Contents/" 2>/dev/null || true; }
window_open() { pgrep -f "^$APP_PATH/Contents/MacOS/" >/dev/null 2>&1; }

# Takes the app's hooks out of Claude Code's settings and puts back the ones it had replaced, as Settings → Undo does.
undo_hooks() { # settings file, state file
  /usr/bin/osascript -l JavaScript - "$1" "$2" <<'JS'
ObjC.import('Foundation')
const read = (p) => ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null))
function run([settings, stateFile]) {
  const s = JSON.parse(read(settings)), state = JSON.parse(read(stateFile)), hooks = s.hooks || {}
  for (const event of Object.keys(hooks)) {
    hooks[event] = hooks[event].map((e) => ({ ...e, hooks: e.hooks.filter((h) => !(h.command || '').startsWith(`'${state.launcher}' hook `)) })).filter((e) => e.hooks.length)
    if (!hooks[event].length) delete hooks[event]
  }
  for (const r of state.removed) (hooks[r.event] = hooks[r.event] || []).push({ hooks: [r.hook] })
  return JSON.stringify({ ...s, hooks }, null, 2)
}
JS
}

# Takes the app's block out of a shell file. A block without its end mark is left alone: where it stops is not known.
undo_shell_block() { # file, first line of the block, last line of the block
  [ -f "$1" ] && grep -qxF "$2" "$1" || return 0
  local without
  without="$(awk -v from="$2" -v to="$3" '
    !inside && $0 == from { inside = 1; next }
    inside && $0 == to { inside = 0; next }
    !inside { print }
    END { if (inside) exit 1 }' "$1")" || { say "Left as it is: $1. The Signoff AI block in it has no end; remove it by hand."; return 0; }
  printf '%s\n' "$without" > "$1" # written into the same file, so a linked one stays linked
}

# The funes entry of Claude Code, back to the command it had before the app shared it.
undo_funes() {
  local shim="$DATA/funes-mcp" line
  [ -f "$shim" ] && grep -qF "$shim" "$HOME/.claude.json" 2>/dev/null || return 0
  command -v claude >/dev/null 2>&1 || stop "the memory tool (funes) is shared through the app, and the claude command to set it back was not found. Nothing was deleted."
  line="$(grep '^exec ' "$shim" | head -1)"
  [ -n "$line" ] || stop "the memory tool (funes) is shared through the app, and its own command was not found. Set it back in Settings → Claude's toolbox first. Nothing was deleted."
  eval "set -- ${line#exec }" # the app wrote this line, each word in quotes
  { claude mcp remove funes --scope user && claude mcp add --scope user funes -- "$@"; } < /dev/null > /dev/null || stop "the memory tool (funes) could not be set back. Nothing was deleted."
}

# Everything is in one function, called on the last line: a download cut short runs nothing.
main() {
  local keep=""
  case "${1:-}" in
    '') ;;
    --keep-data) keep=1 ;;
    *) stop "unknown option $1. The only one is --keep-data." ;;
  esac
  [ "$(uname -s)" = Darwin ] || stop "this command is for the Mac. For Windows and Linux, see https://signoff-ai.web.app/install/#remove"
  case "${HOME:-}" in /?*) ;; *) stop "your home folder is not known." ;; esac

  APP_PATH="/Applications/$APP"
  [ -d "$APP_PATH" ] || APP_PATH="$HOME/Applications/$APP"
  APP_PATH="${SIGNOFF_APP:-$APP_PATH}" # another place, for tests
  DATA="$HOME/Library/Application Support/decision-ide" # the app's first name; it still uses this folder

  # Run in one of the app's own terminals, this would end itself halfway.
  local up=$$
  while [ "${up:-0}" -gt 1 ]; do
    case "$(ps -o command= -p "$up")" in "$APP_PATH/Contents/"*) stop "this is a terminal inside Signoff AI. Run the command in the Terminal app." ;; esac
    up="$(ps -o ppid= -p "$up" | tr -d ' ')"
  done

  local found=() left id
  add() { [ ! -e "$1" ] && [ ! -L "$1" ] || found+=("$1"); }
  add "$APP_PATH"
  add "$HOME/.signoff/host"
  add "$HOME/Library/Application Support/signoff-backups" # earlier copies of the app, from its developer tools
  [ -n "$keep" ] || add "$DATA"
  for id in $IDS; do
    for left in "Preferences/$id.plist" "Caches/$id" "Caches/$id.ShipIt" "HTTPStorages/$id" "WebKit/$id" "Saved Application State/$id.savedState"; do add "$HOME/Library/$left"; done
  done
  for left in "$HOME/Library/Application Support/CrashReporter/Signoff AI_"*.plist "$HOME/Library/Application Support/CrashReporter/Decision IDE_"*.plist \
    "$HOME/Library/Caches/signoff-ai" "$HOME/Library/Logs/signoff-ai"; do add "$left"; done
  for left in "$HOME/.local/bin/signoff" "$HOME/.local/bin/decide"; do
    if [ -f "$left" ] && grep -qF -e "$MARK_NOW" -e "$MARK_OLD" "$left"; then add "$left"; fi
  done
  [ "${#found[@]}" -gt 0 ] || { say "Signoff AI is not on this Mac. Nothing to remove."; return 0; }

  say "This removes Signoff AI from this Mac:"
  for left in "${found[@]}"; do say "  $(du -sh "$left" 2>/dev/null | cut -f1)	$left"; done
  say ""
  say "It also ends the sessions running in the app, takes the app out of Claude Code's settings and your shell file,"
  say "and clears its key in your Keychain and its permissions in System Settings."
  if [ -n "$keep" ]; then say "Your conversations, questions and answers stay in $DATA."
  else say "Your conversations, questions and answers in the app are deleted. This cannot be undone."; fi
  say "Your projects, branches and Claude Code are not touched."
  say "Your account stays. To delete it too, first ask in the app: Settings → General → Feedback."
  say ""
  # The script itself arrives on the standard input, so the answer is read from the terminal.
  local answer="" terminal="${SIGNOFF_ANSWER_FROM:-/dev/tty}" # another place to read it from, for tests
  { printf 'Type remove to go on, or anything else to stop: '; read -r answer < "$terminal"; } 2>/dev/null || stop "there is no terminal to answer in. Nothing was removed."
  [ "$answer" = remove ] || stop "nothing was removed."

  if window_open; then
    say "Quitting Signoff AI..."
    osascript -e 'tell application id "io.github.harshdigi.signoffai" to quit' >/dev/null 2>&1 || true
    local waited=0
    while window_open; do
      [ "$waited" -lt 60 ] || stop "Signoff AI is still open. Quit it, then run the command again. Nothing was deleted."
      sleep 1; waited=$((waited + 1))
    done
  fi

  local settings="$HOME/.claude/settings.json" state="$DATA/terminal-integration.json" next
  if [ -f "$state" ] && [ -f "$settings" ]; then
    next="$(undo_hooks "$settings" "$state")" && [ -n "$next" ] || stop "Claude Code's settings could not be read ($settings). Nothing was deleted."
    printf '%s\n' "$next" > "$settings"
  fi
  for left in "$HOME/.zshrc" "$HOME/.bashrc"; do
    undo_shell_block "$left" '# >>> Signoff AI: claude runs in a shared session (Settings → Undo removes this) >>>' '# <<< Signoff AI <<<'
    undo_shell_block "$left" '# >>> Decision IDE: claude runs in a shared tmux session (Settings → Undo removes this) >>>' '# <<< Decision IDE <<<'
  done
  [ ! -f "$state" ] || rm -f "$state" # undone: a second run, or a kept data folder, must not undo it again
  undo_funes

  # The sessions: the app's own hosts end theirs when asked to stop, and tmux has a server of the app's own.
  local pids; pids="$(app_processes)"
  [ -z "$pids" ] || kill $pids 2>/dev/null || true
  ! command -v tmux >/dev/null 2>&1 || tmux -L decision-ide kill-server >/dev/null 2>&1 || true
  sleep 1

  # Before the app is deleted: macOS finds the permissions through it, and refuses once it is gone.
  local permissions=""
  [ ! -d "$APP_PATH" ] || tccutil reset All "${IDS%% *}" >/dev/null 2>&1 || permissions=left

  local failed=""
  for left in "${found[@]}"; do rm -rf "$left" 2>/dev/null || true; [ ! -e "$left" ] || failed="$failed
  $left"; done
  rmdir "$HOME/.signoff" 2>/dev/null || true
  for id in $IDS; do
    defaults delete "$id" >/dev/null 2>&1 || true
  done
  # Kept data is signed with this key: without it, your earlier answers would read as not answered.
  [ -n "$keep" ] || security delete-generic-password -s "signoff-ai Safe Storage" >/dev/null 2>&1 || true

  [ -z "$failed" ] || stop "these could not be deleted; delete them in Finder:$failed"
  say ""
  [ -z "$permissions" ] || say "Its permissions could not be reset. You can remove them in System Settings → Privacy & Security."
  say "Signoff AI is removed. Open terminals still know the old claude command until you close them."
}

main "$@"
