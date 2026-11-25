#!/bin/bash
# Usage: conduit-worktree.sh <dir> [<commit>]   From the repo root.
# Since the inversion (2026-11-25) main has no apps/: Conduit's shop and seller app are the templates plus
# the conduit/ overlay. This makes a scratch worktree at <dir> (detached at <commit>, default HEAD), writes
# Conduit's apps into <dir>/apps with scripts/conduit/make_apps.ts, adds apps/* back to the workspaces there
# and installs from the local cache, so order-run-all.sh and real-run.sh can run from <dir> as before.
# The worktree is scratch: never commit from it. Remove it with `git worktree remove --force <dir>`.
set -e
D=$1; C=${2:-HEAD}
[ -n "$D" ] || { echo "usage: conduit-worktree.sh <dir> [<commit>]"; exit 1; }
git worktree add -q --detach "$D" "$C"
cd "$D"
bun scripts/conduit/make_apps.ts "$D/apps.tmp" > /dev/null
mkdir -p apps && mv apps.tmp/market apps/market && mv apps.tmp/merchant apps/merchant && rmdir apps.tmp
jq '.workspaces = (["apps/*"] + .workspaces | unique)' package.json > package.json.tmp && mv package.json.tmp package.json
bun install > /dev/null 2>&1
echo "Conduit apps ready in $D/apps (market, merchant)"
