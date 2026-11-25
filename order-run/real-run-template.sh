#!/bin/bash
# Usage: real-run-template.sh <label>   From the repo root. Like real-run.sh, but the shop (3000) and the seller
# app (3001) are a generated shop + seller template pair, built from this checkout and served by vite preview.
# Vite mock mode keeps relay isolation on (every Nostr read and write goes to ws://127.0.0.1:7777 only), and the
# default relay is an unresolvable .invalid host, so a leak past the local relay cannot reach anyone.
# VITE_LIGHTNING_NETWORK=mainnet turns real Lightning on. Wallet connections are entered by the owner in their
# browser and never pass through this machine's files or logs.
R=${RUN_DIR:-/tmp}/real-run-$1
mkdir -p $R
if ss -ltn | grep -qE ':7777 |:3001 |:3000 '; then echo "ports busy"; exit 1; fi
stop(){ for p in 7777 3001 3000; do pid=$(ss -ltnp 2>/dev/null | grep ":$p " | sed -E 's/.*pid=([0-9]+).*/\1/' | head -1); [ -n "$pid" ] && kill $pid; done; }
trap stop EXIT
# SKIP_BUILD=1 reuses the projects already built in the run folder.
if [ "$SKIP_BUILD" != "1" ]; then
(cd packages/core && bun run build > $R/core-build.log 2>&1) || { echo "core build failed"; exit 1; }
for t in shop:create_shop sell:create_sell; do
  d=$R/${t%:*}
  rm -rf $d
  bun scripts/templates/${t#*:}.ts $d > $R/${t%:*}-generate.log 2>&1 || { echo "${t%:*} generate failed"; exit 1; }
  printf 'VITE_DEFAULT_RELAY_URL=wss://relay.invalid\n' > $d/.env
  (cd $d && bun install --prefer-offline > $R/${t%:*}-install.log 2>&1 && bun scripts/generate-routes.ts > /dev/null \
    && VITE_LIGHTNING_NETWORK=mainnet VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 bunx vite build --mode mock > $R/${t%:*}-build.log 2>&1) \
    || { echo "${t%:*} build failed"; tail -5 $R/${t%:*}-build.log; exit 1; }
done
fi
RELAY_DATA_DIR=$R/relay-data bun scripts/dev/relay_bun.ts > $R/relay.log 2>&1 &
(cd $R/sell && exec bunx vite preview --port 3001 --host 127.0.0.1 --strictPort > $R/sell-preview.log 2>&1) &
(cd $R/shop && exec bunx vite preview --port 3000 --host 127.0.0.1 --strictPort > $R/shop-preview.log 2>&1) &
echo "run folder $R"
wait
