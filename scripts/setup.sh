#!/usr/bin/env bash
#
# One-time setup: clone Vencord, install its dependencies, copy the plugin in
# and build. Does NOT touch your Discord install - run scripts/install.sh for
# that, as a separate, deliberate step.
#
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

command -v git >/dev/null || { echo "git is required"; exit 1; }
command -v node >/dev/null || { echo "node is required (>= 22)"; exit 1; }

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
    echo "node >= 22 required, found $(node -v)"
    exit 1
fi

# Vencord pins pnpm via packageManager, so let corepack provide it
corepack enable >/dev/null 2>&1 || true

if [ ! -d Vencord ]; then
    echo "==> cloning Vencord"
    git clone https://github.com/Vendicated/Vencord.git Vencord
else
    echo "==> Vencord already cloned, pulling latest"
    git -C Vencord pull --ff-only || echo "    (pull skipped)"
fi

echo "==> installing Vencord dependencies"
(cd Vencord && pnpm install --frozen-lockfile)

"$ROOT/scripts/sync.sh"

echo "==> building"
(cd Vencord && pnpm build)

cat <<'EOF'

Setup complete.

Next steps:
  1. Quit Discord completely (Cmd+Q, not just closing the window).
  2. Run scripts/install.sh - this points Discord at this build.
  3. Start Discord, open Settings -> Vencord -> Plugins, enable "MediaTab".
  4. Reload Discord (Cmd+R). A Media icon appears in the channel header.
EOF
