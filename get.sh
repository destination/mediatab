#!/usr/bin/env bash
#
# MediaTab one-command installer for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/destination/mediatab/main/get.sh | bash
#
# Downloads MediaTab, builds it against the latest Vencord, and hooks it up.
# Run it again any time to update.
#
# Nothing here needs sudo, and Discord's own files are never modified. Read the
# script first if you like - that's the point of it being short.
#
set -euo pipefail

INSTALL_DIR="${MEDIATAB_DIR:-$HOME/mediatab}"
REPO="https://github.com/destination/mediatab.git"

bold() { printf '\033[1m%s\033[0m\n' "$1"; }
step() { printf '\n\033[36m==> %s\033[0m\n' "$1"; }
say()  { printf '    %s\n' "$1"; }
fail() { printf '\n\033[31m!! %s\033[0m\n' "$1"; exit 1; }

cat <<'BANNER'

  MediaTab - a media browser for Discord
  https://github.com/destination/mediatab

BANNER

# ── prerequisites ──────────────────────────────────────────────────────────
step "Checking what's already installed"

missing=()
command -v git >/dev/null 2>&1 || missing+=(git)
command -v node >/dev/null 2>&1 || missing+=(node)

if [ ${#missing[@]} -gt 0 ]; then
    if [ "$(uname -s)" = "Darwin" ] && command -v brew >/dev/null 2>&1; then
        step "Installing ${missing[*]} with Homebrew"
        for pkg in "${missing[@]}"; do
            [ "$pkg" = "node" ] && pkg="node@22"
            brew install "$pkg"
        done
    else
        printf '\n\033[31m!! Missing: %s\033[0m\n' "${missing[*]}"
        cat <<'EOF'

Install them and run this again:

  Node.js  https://nodejs.org/  (the LTS version)
  git      https://git-scm.com/downloads

On macOS, "xcode-select --install" gets you git.
EOF
        exit 1
    fi
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 22 ]; then
    fail "Node.js 22 or newer is required, but this machine has $(node -v). Update it at https://nodejs.org/"
fi
say "Node $(node -v), $(git --version)"

# ── Vencord must already be installed ──────────────────────────────────────
find_vencord() {
    [ -n "${VENCORD_DIR:-}" ] && { echo "$VENCORD_DIR"; return; }
    local dirs=()
    case "$(uname -s)" in
        Darwin) dirs+=("$HOME/Library/Application Support/Vencord") ;;
        Linux)  dirs+=("${XDG_CONFIG_HOME:-$HOME/.config}/Vencord"
                       "$HOME/.var/app/dev.vencord.Vesktop/config/Vencord") ;;
    esac
    local d
    for d in "${dirs[@]}"; do [ -d "$d/dist" ] && { echo "$d"; return; }; done
    return 1
}

if ! VENCORD_FOUND="$(find_vencord)"; then
    printf '\n\033[31m!! Vencord does not look installed yet.\033[0m\n'
    cat <<'EOF'

MediaTab is a Vencord plugin, so Vencord has to be there first:

  1. Download it from https://vencord.dev/download/
  2. Run the installer, click Install
  3. Start Discord and check Settings has a Vencord section
  4. Run this command again
EOF
    exit 1
fi
say "Found Vencord at $VENCORD_FOUND"

# ── get the code ───────────────────────────────────────────────────────────
if [ -d "$INSTALL_DIR/.git" ]; then
    step "Updating MediaTab"
    git -C "$INSTALL_DIR" pull --ff-only --quiet
else
    step "Downloading MediaTab to $INSTALL_DIR"
    git clone --quiet "$REPO" "$INSTALL_DIR"
fi

# ── close Discord ──────────────────────────────────────────────────────────
discord_up() {
    pgrep -x Discord >/dev/null 2>&1 || pgrep -x DiscordCanary >/dev/null 2>&1 ||
    pgrep -x DiscordPTB >/dev/null 2>&1 || pgrep -x Vesktop >/dev/null 2>&1 ||
    pgrep -x vesktop >/dev/null 2>&1
}

if discord_up; then
    step "Closing Discord"
    say "It has to be shut for the last step. Fine to reopen straight after."
    if [ "$(uname -s)" = "Darwin" ]; then
        osascript -e 'quit app "Discord"' 2>/dev/null || true
    else
        pkill -x Discord 2>/dev/null || true
        pkill -x Vesktop 2>/dev/null || true
    fi
    for _ in 1 2 3 4 5 6 7 8 9 10; do
        discord_up || break
        sleep 1
    done
    discord_up && fail "Discord wouldn't close. Quit it by hand and run this again."
fi

# ── build and hook up ──────────────────────────────────────────────────────
export MEDIATAB_BOOTSTRAP=1

step "Building against the latest Vencord (a couple of minutes the first time)"
"$INSTALL_DIR/scripts/setup.sh"

step "Hooking it into Discord"
"$INSTALL_DIR/scripts/install.sh"

printf '\033[32m'
cat <<'DONE'

  Done.

  1. Open Discord
  2. Settings -> Vencord -> Plugins
  3. Search "MediaTab" and switch it on
  4. Press Cmd+R (or Ctrl+R) to reload

  A picture icon appears at the top right of any chat, next to the pin.

  To update later, run this same command again.

DONE
printf '\033[0m'
