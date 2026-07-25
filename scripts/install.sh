#!/usr/bin/env bash
#
# Points your existing Vencord install at THIS build.
#
# Vencord's installer patches Discord's app.asar into a two-line shim that does
#
#     require("<vencord data dir>/dist/patcher.js")
#
# So there is nothing to re-patch. This script makes that dist folder a symlink
# to this checkout's build output. Rebuilds then go live immediately - no
# installer, no re-injecting, and Discord's own app bundle is never touched.
#
# Settings, themes and enabled plugins live elsewhere in the same folder and are
# not affected. The original prebuilt dist is moved aside, not deleted.
#
# Reversible with scripts/uninstall.sh.
#
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib.sh
. "$ROOT/scripts/lib.sh"

OUR_DIST="$ROOT/Vencord/dist"
[ -f "$OUR_DIST/patcher.js" ] || { echo "No build found. Run scripts/setup.sh first."; exit 1; }

require_discord_closed

VENCORD_DIR="$(vencord_dir)" || no_vencord_found
LIVE_DIST="$VENCORD_DIR/dist"

echo "==> found Vencord at $VENCORD_DIR"

if [ ! -e "$LIVE_DIST" ] && [ ! -L "$LIVE_DIST" ]; then
    cat <<EOF

$VENCORD_DIR exists but has no dist/ folder, which means Vencord is not
actually hooked into Discord yet.

Run the Vencord installer once (https://vencord.dev/download/), start Discord to
confirm Vencord loads, then run this again.
EOF
    exit 1
fi

# Only worth backing up on a first install, when there's a real stock build to
# displace. Re-runs (i.e. updates) change nothing about settings, and backing up
# every time just litters the folder.
if [ ! -L "$LIVE_DIST" ] && [ -d "$VENCORD_DIR/settings" ]; then
    echo "==> backing up Vencord settings"
    BACKUP="$ROOT/vencord-settings-backup-$(date +%Y%m%d-%H%M%S)"
    cp -R "$VENCORD_DIR/settings" "$BACKUP"
    echo "    saved to $BACKUP"
fi

if [ -L "$LIVE_DIST" ]; then
    echo "==> already linked, refreshing"
    rm "$LIVE_DIST"
elif [ -d "$LIVE_DIST" ]; then
    STOCK="$VENCORD_DIR/dist-stock-$(date +%Y%m%d-%H%M%S)"
    echo "==> moving the stock Vencord build aside"
    mv "$LIVE_DIST" "$STOCK"
    echo "    saved to $STOCK"
fi

# Windows without developer mode can't make symlinks; fall back to a copy
if ln -s "$OUR_DIST" "$LIVE_DIST" 2>/dev/null; then
    echo "==> linked $LIVE_DIST -> $OUR_DIST"
    LINKED=1
else
    echo "==> symlinks unavailable, copying the build instead"
    cp -R "$OUR_DIST" "$LIVE_DIST"
    LINKED=0
fi

# The prebuilt auto-updater replaces dist/ with a downloaded release, which
# would wipe this build out. A source build updates via scripts/setup.sh.
SETTINGS="$VENCORD_DIR/settings/settings.json"
if [ -f "$SETTINGS" ] && grep -q '"autoUpdate": true' "$SETTINGS"; then
    echo "==> disabling Vencord's auto-updater (it would overwrite this build)"
    if [ "$(uname -s)" = "Darwin" ]; then
        /usr/bin/sed -i '' 's/"autoUpdate": true/"autoUpdate": false/' "$SETTINGS"
    else
        sed -i 's/"autoUpdate": true/"autoUpdate": false/' "$SETTINGS"
    fi
    echo "    update with ./scripts/update.sh instead"
fi

# the one-command installer prints its own closing instructions
if [ -n "${MEDIATAB_BOOTSTRAP:-}" ]; then
    [ "$LINKED" = "1" ] || echo "    (copied rather than linked - re-run this after each build)"
    exit 0
fi

cat <<'EOF'

Done. Now:
  1. Start Discord.
  2. Settings -> Vencord -> Plugins, search "MediaTab", enable it.
  3. Reload Discord (Ctrl+R / Cmd+R) - patches only apply on a fresh load.

A Media icon appears in the channel header, next to the pin and member-list
icons.
EOF

if [ "$LINKED" = "1" ]; then
    echo
    echo "From now on ./scripts/build.sh is enough - the link means new builds go"
    echo "live straight away, you just reload Discord."
else
    echo
    echo "Note: the build was copied rather than linked, so re-run this script"
    echo "after each ./scripts/build.sh. (Enable Windows Developer Mode to get"
    echo "symlinks and skip that step.)"
fi
