#!/usr/bin/env bash
#
# Rebuild after editing the plugin. Discord picks the new build up on reload
# (Cmd+R) once scripts/install.sh has been run one time.
#
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib.sh
. "$ROOT/scripts/lib.sh"

"$ROOT/scripts/sync.sh"
(cd "$ROOT/Vencord" && $(pnpm_cmd) build)

echo
echo "Built. Reload Discord with Cmd+R to pick it up."
