#!/bin/bash
# Usage: order-run-all.sh <label>   Runs the whole checkpoint order on a fresh local relay. From the repo root.
# BUILT=1 runs built apps; TEMPLATE=1 runs a generated shop template as the buyer app;
# TEMPLATE=1 SELL_TEMPLATE=1 also runs a generated seller template as the merchant app.
# The step scripts live beside this file; each run gets its own folder under RUN_DIR (default /tmp).
SRC=$(cd "$(dirname "$0")" && pwd); R=${RUN_DIR:-/tmp}/order-run-$1
rm -rf $R; mkdir -p $R; cp -r $SRC/step.ts $SRC/steps $SRC/naddr.ts $R/
if ss -ltn | grep -qE ':7777|:3001|:3000'; then echo "ports busy"; exit 1; fi
stop(){ for p in 7777 3001 3000; do pid=$(ss -ltnp 2>/dev/null | grep ":$p " | sed -E 's/.*pid=([0-9]+).*/\1/' | head -1); [ -n "$pid" ] && kill $pid; done; }
trap stop EXIT
# RECORD=1 also records each step (video + trace); RECORD_DEST=<folder> then packs them there (record-pack.sh).
[ "$RECORD" = "1" ] && exec > >(tee $R/summary.txt) 2>&1
RELAY_DATA_DIR=$R/relay-data bun scripts/dev/relay_bun.ts > $R/relay.log 2>&1 & P1=$!
if [ "$TEMPLATE" = "1" ]; then
  # Shop template: core is built, a standalone shop is generated from the buyer app into $R/shop, installed,
  # built in mock mode against the local relay and served on 3000. The merchant app is built from the repo.
  # The default relay is an unresolvable .invalid host, so a leak past the local relay cannot reach anyone.
  (cd packages/core && bun run build > $R/core-build.log 2>&1) || { echo "core build failed"; exit 1; }
  bun scripts/templates/create_shop.ts $R/shop > $R/shop-generate.log 2>&1 || { echo "generate failed"; tail -5 $R/shop-generate.log; exit 1; }
  # Generated projects depend on @conduit-markets/core from npm. Until it is published there (and to test this
  # branch's core), pack core here and point each scratch project at the tarball, as template:check does.
  if [ -f scripts/support/pack_core.ts ]; then
    bun scripts/support/pack_core.ts tarball $R > $R/core-pack.log 2>&1 || { echo "core pack failed"; tail -5 $R/core-pack.log; exit 1; }
    TGZ=$(ls $R/*.tgz | head -1)
    # Bun caches a file: tarball by path: name it by its contents so a reused run label never installs a stale core.
    H=$(sha256sum "$TGZ" | cut -c1-12); mv "$TGZ" "${TGZ%.tgz}-$H.tgz"; TGZ="${TGZ%.tgz}-$H.tgz"
    use_core_tarball() { python3 -c "import json,sys; p=sys.argv[1]+'/package.json'; d=json.load(open(p)); d['dependencies']['@conduit-markets/core']='file:'+sys.argv[2]; json.dump(d,open(p,'w'),indent=2)" "$1" "$TGZ"; rm -f "$1/bun.lock"; }
    use_core_tarball $R/shop
  fi
  printf 'VITE_DEFAULT_RELAY_URL=wss://relay.invalid\n' > $R/shop/.env
  (cd $R/shop && bun install --prefer-offline > $R/shop-install.log 2>&1 && bun scripts/generate-routes.ts > /dev/null && VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 bunx vite build --mode mock > $R/shop-build.log 2>&1) || { echo "shop build failed"; tail -5 $R/shop-build.log $R/shop-install.log; exit 1; }
  if [ "$SELL_TEMPLATE" = "1" ]; then
    # Seller template too: a generated seller project replaces the merchant app (a shop + seller template pair).
    bun scripts/templates/create_sell.ts $R/sell > $R/sell-generate.log 2>&1 || { echo "sell generate failed"; tail -5 $R/sell-generate.log; exit 1; }
    printf 'VITE_DEFAULT_RELAY_URL=wss://relay.invalid\n' > $R/sell/.env
    [ -n "$TGZ" ] && use_core_tarball $R/sell
    (cd $R/sell && bun install --prefer-offline > $R/sell-install.log 2>&1 && bun scripts/generate-routes.ts > /dev/null && VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 bunx vite build --mode mock > $R/merchant-build.log 2>&1) || { echo "sell build failed"; tail -5 $R/merchant-build.log $R/sell-install.log; exit 1; }
    MDIR=$R/sell
  else
    (cd apps/merchant && VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 bunx vite build --mode mock > $R/merchant-build.log 2>&1) || { echo "merchant build failed"; exit 1; }
    MDIR=apps/merchant
  fi
  (cd $MDIR && exec bunx vite preview --port 3001 --host 127.0.0.1 --strictPort > $R/merchant-vite.log 2>&1) & P2=$!
  (cd $R/shop && exec bunx vite preview --port 3000 --host 127.0.0.1 --strictPort > $R/market-vite.log 2>&1) & P3=$!
elif [ "$BUILT" = "1" ]; then
  # Built apps: core is built first, each app is built in mock mode against core's dist, then served by vite preview.
  (cd packages/core && bun run build > $R/core-build.log 2>&1) || { echo "core build failed"; exit 1; }
  for a in merchant market; do (cd apps/$a && VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 bunx vite build --mode mock > $R/$a-build.log 2>&1) || { echo "$a build failed"; tail -5 $R/$a-build.log; exit 1; }; done
  (cd apps/merchant && exec bunx vite preview --port 3001 --host 127.0.0.1 --strictPort > $R/merchant-vite.log 2>&1) & P2=$!
  (cd apps/market && exec bunx vite preview --port 3000 --host 127.0.0.1 --strictPort > $R/market-vite.log 2>&1) & P3=$!
else
(cd apps/merchant && VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 exec bunx vite --mode mock --port 3001 --host 127.0.0.1 --strictPort > $R/merchant-vite.log 2>&1) & P2=$!
(cd apps/market && VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 exec bunx vite --mode mock --port 3000 --host 127.0.0.1 --strictPort > $R/market-vite.log 2>&1) & P3=$!
fi
for i in $(seq 1 90); do curl -s -o /dev/null http://127.0.0.1:3001/ && curl -s -o /dev/null http://127.0.0.1:3000/ && ss -ltn | grep -q ':7777' && break; sleep 1; done
run(){ app=$1; step=$2; label=$3; echo "$label|$app|$step|$CLICK" >> $R/order.txt; echo "### $label"; bun $R/step.ts $app $R/steps/$step.ts $label 2>&1 | grep -vE '^inputs:|^buttons:|^  (input|button|select|textarea):|^headings:|^blocked' | cut -c1-${4:-600} | head -8; }
run merchant signin m1
PUBLISH=1 run merchant m-shipping m2
run merchant m-product-fill m3
PUBLISH=1 run merchant m-product-publish m4 200
NADDR=$(bun $R/naddr.ts $R/relay-data/events.jsonl)
sed -i -E "s#/products/naddr1[a-z0-9]+#/products/$NADDR#" $R/steps/b-add2.ts
run market signin b1
run market b-add2 b2
SEND=1 run market b-send-order b3
CLICK='^Accept order$' WAIT=15000 run merchant m-click m6
run merchant m-inv2 m7 900
LOAD=10000 CLICK='^Confirm payment received$' WAIT=4000 CLICK2='^(Confirm payment|Confirm|Yes, confirm|Mark as paid|Confirm payment received)$' WAIT2=14000 run merchant m-click m8
run merchant m-ship m9 500
LOAD=10000 CLICK='^Mark delivered$' WAIT=14000 run merchant m-click m10
run market b-message b4
run merchant m-message m11
LEN=700 run market m-look b5 900
LEN=420 run merchant m-look m12 600
python3 - "$R/relay-data/events.jsonl" <<'PY'
import sys,json,collections
c=collections.Counter()
for line in open(sys.argv[1]):
    if line.strip():
        e=json.loads(line); e=e.get('event',e); c[e['kind']]+=1
        if e['kind']==30402: print('listing stock', {t[0]:t[1] for t in e['tags'] if len(t)>1}.get('stock'))
print('relay kinds', dict(sorted(c.items())))
PY
grep -l -i "pageerror\|page errors: [1-9]" $R/out/*.txt 2>/dev/null | head -3
[ "$RECORD" = "1" ] && [ -n "$RECORD_DEST" ] && { sleep 1; $SRC/record-pack.sh $R "$RECORD_DEST"; }
