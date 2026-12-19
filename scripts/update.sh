#!/usr/bin/env bash
#
# Updates Vencord to the latest upstream, rebuilds with the plugin, and checks
# that the plugin's Discord patch still matches Discord's current code.
#
# This replaces Vencord's built-in auto-updater, which install.sh turns off
# because it would replace the build with a downloaded release.
#
# Safe to run any time. Nothing here touches Discord or your settings.
#
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib.sh
. "$ROOT/scripts/lib.sh"

cd "$ROOT"

[ -d Vencord ] || { echo "Vencord/ is missing - run scripts/setup.sh first."; exit 1; }

echo "==> current Vencord version: $(node -p "require('./Vencord/package.json').version")"

echo "==> pulling the latest Vencord"
BEFORE="$(git -C Vencord rev-parse HEAD)"
git -C Vencord pull --ff-only
AFTER="$(git -C Vencord rev-parse HEAD)"

if [ "$BEFORE" = "$AFTER" ]; then
    echo "    already up to date"
else
    echo "    updated to $(node -p "require('./Vencord/package.json').version")"
    echo "==> installing dependencies"
    (cd Vencord && $(pnpm_cmd) install --frozen-lockfile)
fi

# Other user plugins cloned next to MediaTab (for example MessageLoggerEnhanced)
# are their own git checkouts; pull them too.
for repo in Vencord/src/userplugins/*/.git; do
    [ -e "$repo" ] || continue
    dir="$(dirname "$repo")"
    echo "==> pulling $(basename "$dir")"
    git -C "$dir" pull --ff-only
done

echo "==> syncing the plugin"
"$ROOT/scripts/sync.sh"

echo "==> typechecking"
# Third-party user plugins often lag behind Vencord's types (deprecated names that
# still work at runtime), so their errors only warn. Errors anywhere else stop here.
TSC_OUT="$(cd Vencord && $(pnpm_cmd) test:ts 2>&1)" || {
    OTHER="$(printf '%s\n' "$TSC_OUT" | grep 'error TS' | grep -v '^src/userplugins/' || true)"
    OURS="$(printf '%s\n' "$TSC_OUT" | grep '^src/userplugins/mediaTab/' || true)"
    if [ -n "$OTHER$OURS" ] || ! printf '%s\n' "$TSC_OUT" | grep -q 'error TS'; then
        printf '%s\n' "$TSC_OUT"
        exit 1
    fi
    echo "    warning: type errors in third-party user plugins (build continues):"
    printf '%s\n' "$TSC_OUT" | grep 'error TS' | cut -d'(' -f1 | sort | uniq -c | sed 's/^/     /'
}

echo "==> checking the plugin's patch against Discord's current code"
if node tests/fetch-discord-bundle.mjs >/dev/null 2>&1; then
    if node tests/run.mjs >/dev/null 2>&1; then
        echo "    all tests pass - the header patch still matches Discord"
    else
        echo
        echo '!!  Some tests failed. The header button may not appear.'
        echo '!!  Run `node tests/run.mjs` to see which, then read docs/MAINTENANCE.md.'
        echo
    fi
else
    echo "    (couldn't fetch Discord's bundle - skipping the patch check)"
fi

echo "==> building"
(cd Vencord && $(pnpm_cmd) build)

VENCORD_DIR="$(vencord_dir 2>/dev/null || true)"
if [ -n "$VENCORD_DIR" ] && [ -L "$VENCORD_DIR/dist" ]; then
    echo
    echo "Done. The build is linked, so it's already live - reload Discord (Cmd+R)."
else
    echo
    echo "Done. Run ./scripts/install.sh to put the new build in place."
fi
