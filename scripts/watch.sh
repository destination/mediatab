#!/usr/bin/env bash
#
# Development loop: rebuilds whenever a plugin file changes, so you only need
# to hit Cmd+R in Discord.
#
# Uses fswatch if it's installed (brew install fswatch), otherwise falls back to
# a 2 second polling loop.
#
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/plugin/mediaTab"

rebuild() {
    echo "==> change detected, rebuilding $(date +%H:%M:%S)"
    "$ROOT/scripts/sync.sh" >/dev/null
    (cd "$ROOT/Vencord" && pnpm build) 2>&1 | grep -E "ERROR|error|⚡" || true
    echo "    done - press Cmd+R in Discord"
}

rebuild

if command -v fswatch >/dev/null; then
    echo "watching $SRC with fswatch (ctrl-c to stop)"
    fswatch -o "$SRC" | while read -r _; do rebuild; done
else
    echo "watching $SRC by polling every 2s (install fswatch for instant rebuilds)"
    LAST=""
    while true; do
        NOW="$(find "$SRC" -type f -exec stat -f '%m %N' {} + | sort | md5)"
        if [ "$NOW" != "$LAST" ] && [ -n "$LAST" ]; then rebuild; fi
        LAST="$NOW"
        sleep 2
    done
fi
