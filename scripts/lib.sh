#!/usr/bin/env bash
#
# Shared helpers. Sourced by install.sh / uninstall.sh / build.sh.
#

# Where Vencord keeps its data. Vencord itself computes this as a sibling of
# Discord's userData folder (src/main/patcher.ts), which works out to:
#
#   macOS    ~/Library/Application Support/Vencord
#   Linux    ~/.config/Vencord          (or $XDG_CONFIG_HOME/Vencord)
#   Windows  %APPDATA%\Vencord          (via Git Bash / MSYS)
#
# Override with VENCORD_DIR=... if you have an unusual install, e.g. Vesktop
# or a flatpak.
vencord_dir() {
    if [ -n "${VENCORD_DIR:-}" ]; then
        echo "$VENCORD_DIR"
        return
    fi

    local candidates=()
    case "$(uname -s)" in
        Darwin)
            candidates+=("$HOME/Library/Application Support/Vencord")
            candidates+=("$HOME/Library/Application Support/VencordData")
            ;;
        Linux)
            candidates+=("${XDG_CONFIG_HOME:-$HOME/.config}/Vencord")
            candidates+=("${XDG_CONFIG_HOME:-$HOME/.config}/VencordData")
            candidates+=("$HOME/.var/app/dev.vencord.Vesktop/config/Vencord")
            ;;
        MINGW* | MSYS* | CYGWIN*)
            candidates+=("${APPDATA:-$HOME/AppData/Roaming}/Vencord")
            candidates+=("${APPDATA:-$HOME/AppData/Roaming}/VencordData")
            ;;
    esac

    # prefer one that already has a build in it
    local dir
    for dir in "${candidates[@]}"; do
        [ -f "$dir/dist/patcher.js" ] && { echo "$dir"; return; }
    done
    for dir in "${candidates[@]}"; do
        [ -d "$dir" ] && { echo "$dir"; return; }
    done

    return 1
}

# How to run pnpm on this machine. Vencord pins pnpm via package.json's
# packageManager field, so corepack is the intended route - but corepack isn't
# always enabled, and enabling it can need permissions the user hasn't got.
# Fall back to whatever works rather than failing the install.
pnpm_cmd() {
    if command -v pnpm >/dev/null 2>&1; then
        echo "pnpm"
    elif command -v corepack >/dev/null 2>&1; then
        echo "corepack pnpm"
    else
        echo "npx --yes pnpm"
    fi
}

# True when Discord (or Vesktop) is running.
discord_running() {
    pgrep -x Discord >/dev/null 2>&1 && return 0
    pgrep -x DiscordCanary >/dev/null 2>&1 && return 0
    pgrep -x DiscordPTB >/dev/null 2>&1 && return 0
    pgrep -x Vesktop >/dev/null 2>&1 && return 0
    pgrep -x vesktop >/dev/null 2>&1 && return 0
    # Windows, via Git Bash
    command -v tasklist >/dev/null 2>&1 &&
        tasklist 2>/dev/null | grep -qi "^Discord.exe" && return 0
    return 1
}

require_discord_closed() {
    if discord_running; then
        echo "Discord is still running. Quit it completely and run this again."
        echo "  macOS:   Cmd+Q (closing the window is not enough)"
        echo "  Windows: right-click the tray icon, Quit Discord"
        echo "  Linux:   quit from the tray, or pkill -x Discord"
        exit 1
    fi
}

no_vencord_found() {
    cat <<'EOF'
Could not find a Vencord install.

This project adds a plugin to an existing Vencord install - it does not install
Vencord for you. Install it first from:

    https://vencord.dev/download/

Then run this script again.

If Vencord is installed somewhere unusual (Vesktop, flatpak, a portable
install), point the script at it:

    VENCORD_DIR="/path/to/Vencord" ./scripts/install.sh
EOF
    exit 1
}
