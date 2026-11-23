#!/usr/bin/env bash
# Runs the handoff checks. Usage: gate.sh [fast|full]
# fast = typecheck x4, lint, unit tests, cycles, relay, telemetry, api, boundaries
# full = fast + three builds + browser tests
ROOT=${REPO:-$(pwd)}   # run from the repo root, or set REPO
LOG=$(dirname "$0")/gate-logs; mkdir -p "$LOG"
mode=${1:-fast}; fail=0
run() { name=$1; shift; if ( "$@" ) >"$LOG/$name.log" 2>&1; then echo "PASS $name $(tail -n 3 "$LOG/$name.log" | tr '\n' ' ' | cut -c1-160)"; else echo "FAIL $name (see $LOG/$name.log)"; tail -n 25 "$LOG/$name.log"; fail=1; fi; }
for p in packages/core packages/ui apps/market apps/merchant; do
  run "tsc-$(basename $p)" bash -c "cd $ROOT/$p && bun ../../node_modules/@typescript/native/bin/tsc --noEmit -p . --pretty false"
done
cd "$ROOT"
run lint bun run lint
run test bun test
for c in cycles:check relay:check telemetry:check api:check boundaries:check; do run "${c%%:*}" bun run $c; done
if [ "$mode" = full ]; then
  run build bun run build
  run build-production bun run build:production
  run build-preview bun run build:preview
  run test-browser bun run test:browser
fi
exit $fail
