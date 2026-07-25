#!/usr/bin/env bash
#
# One-time setup: clone Vencord, install its dependencies, copy the plugin in
# and build. Safe to re-run - it pulls the latest Vencord each time.
#
# Does NOT touch your Discord install; run scripts/install.sh for that, as a
# separate, deliberate step.
#
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib.sh
. "$ROOT/scripts/lib.sh"
cd "$ROOT"

command -v git >/dev/null || { echo "git is required"; exit 1; }
command -v node >/dev/null || { echo "node is required (>= 22)"; exit 1; }

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
    echo "node >= 22 required, found $(node -v)"
    exit 1
fi

# Vencord pins pnpm via packageManager, so let corepack provide it if it can
corepack enable >/dev/null 2>&1 || true
PNPM="$(pnpm_cmd)"

if [ ! -d Vencord ]; then
    echo "==> cloning Vencord"
    git clone --quiet https://github.com/Vendicated/Vencord.git Vencord
else
    echo "==> updating Vencord to the latest"
    git -C Vencord pull --ff-only --quiet || echo "    (pull skipped - local changes?)"
fi
echo "    Vencord $(node -p "require('./Vencord/package.json').version")"

echo "==> installing Vencord dependencies"
(cd Vencord && $PNPM install --frozen-lockfile)

"$ROOT/scripts/sync.sh"

echo "==> building"
(cd Vencord && $PNPM build)

# the one-command installer prints its own instructions
if [ -z "${MEDIATAB_BOOTSTRAP:-}" ]; then
    cat <<'EOF'

Setup complete.

Next steps:
  1. Quit Discord completely (Cmd+Q, or tray icon -> Quit).
  2. Run scripts/install.sh - this points Vencord at this build.
  3. Start Discord, open Settings -> Vencord -> Plugins, enable "MediaTab".
  4. Reload Discord (Ctrl+R / Cmd+R). A Media icon appears in the channel header.
EOF
fi
