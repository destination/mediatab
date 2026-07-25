#!/usr/bin/env bash
#
# Puts your stock Vencord build back. Discord itself is never modified by these
# scripts, so this only swaps the dist folder back to the one Vencord's own
# installer put there.
#
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib.sh
. "$ROOT/scripts/lib.sh"

require_discord_closed

VENCORD_DIR="$(vencord_dir)" || no_vencord_found
LIVE_DIST="$VENCORD_DIR/dist"

if [ ! -L "$LIVE_DIST" ] && [ ! -d "$LIVE_DIST" ]; then
    echo "Nothing installed at $LIVE_DIST."
    exit 0
fi

if [ -L "$LIVE_DIST" ]; then
    rm "$LIVE_DIST"
    echo "==> unlinked this build"
else
    # copy-install: only remove it if it really is ours
    if grep -q "MediaTab" "$LIVE_DIST/renderer.js" 2>/dev/null; then
        rm -rf "$LIVE_DIST"
        echo "==> removed this build"
    else
        echo "$LIVE_DIST is not this project's build - leaving it alone."
        exit 0
    fi
fi

# newest stock backup wins
STOCK="$(ls -d "$VENCORD_DIR"/dist-stock-* 2>/dev/null | sort | tail -1 || true)"
if [ -n "$STOCK" ]; then
    mv "$STOCK" "$LIVE_DIST"
    echo "==> restored the stock Vencord build from $(basename "$STOCK")"
    echo
    echo "Done. Re-enable auto-update in Settings -> Vencord if you want it back."
else
    cat <<'EOF'
==> no stock build was found to restore

Discord will start without Vencord until you reinstall it from
https://vencord.dev/download/
EOF
fi
