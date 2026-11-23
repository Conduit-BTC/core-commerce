#!/usr/bin/env bash
# Review helper for a split sub-task. Usage: review.sh [fast|full]
S=$(cd "$(dirname "$0")" && pwd); cd "${REPO:-$(pwd)}"   # run from the repo root, or set REPO
git add -A packages apps scripts tests 2>/dev/null
git status --short | sed 's/^/  /' | head -40
bun $S/tools/decls.ts dump $S/decls-after.json >/dev/null
bun $S/tools/decls.ts diff $S/decls-current.json $S/decls-after.json | grep -vE '^$' | tail -12
bun $S/tools/tx.ts dump $S/tx-after.json >/dev/null
bun $S/tools/tx.ts diff $S/tx-current.json $S/tx-after.json | tail -1
$S/gate.sh ${1:-fast} 2>&1 | cut -c1-105
bun run boundaries:check 2>&1 | grep 'violations in total'
git diff --cached --stat -- scripts/ci/api_snapshot | tail -1
