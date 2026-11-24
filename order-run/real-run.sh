#!/bin/bash
# Usage: real-run.sh <label>   From the repo root. Starts the controlled relay and both apps for a
# real-payment run driven by the owner in their own browser through an SSH tunnel.
# Vite mock mode keeps relay isolation on (every Nostr read and write goes to ws://127.0.0.1:7777 only);
# VITE_LIGHTNING_NETWORK=mainnet turns real Lightning on. Wallet connections are entered by the owner
# in their browser and never pass through this machine's files or logs.
R=${RUN_DIR:-/tmp}/real-run-$1
mkdir -p $R
if ss -ltn | grep -qE ':7777 |:5301 |:5302 '; then echo "ports busy"; exit 1; fi
stop(){ for p in 7777 5301 5302; do pid=$(ss -ltnp 2>/dev/null | grep ":$p " | sed -E 's/.*pid=([0-9]+).*/\1/' | head -1); [ -n "$pid" ] && kill $pid; done; }
trap stop EXIT
RELAY_DATA_DIR=$R/relay-data bun scripts/dev/relay_bun.ts > $R/relay.log 2>&1 &
for a in merchant:5301 market:5302; do
  (cd apps/${a%:*} && VITE_LIGHTNING_NETWORK=mainnet VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 exec bunx vite --mode mock --port ${a#*:} --host 127.0.0.1 --strictPort > $R/${a%:*}-vite.log 2>&1) &
done
echo "run folder $R"
wait
