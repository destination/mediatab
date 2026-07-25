#!/usr/bin/env bash
# Copies the plugin source into the Vencord checkout so esbuild can resolve
# Vencord's @-aliases. A symlink does NOT work: esbuild resolves the real path,
# which lands outside Vencord/, and tsconfig `paths` then no longer apply.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/plugin/mediaTab"
DEST="$ROOT/Vencord/src/userplugins/mediaTab"

[ -d "$ROOT/Vencord" ] || { echo "Vencord/ is missing - run scripts/setup.sh first"; exit 1; }

mkdir -p "$DEST"
rsync -a --delete "$SRC/" "$DEST/"
echo "synced plugin -> Vencord/src/userplugins/mediaTab"
