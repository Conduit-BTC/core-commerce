# Known issues, batch 21: last boundary imports, pay-now split, protocol caches

Work in `/home/exedev/cc-ki21` (git worktree, branch `known-issues-21`, cut from
`known-issues-20` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-20 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never contact public relays;
never spawn agents; never run `api:update` (the root API must stay at 608);
never download packages or change dependencies; never touch `.github/`.
`docs/architecture/` is mine: read `known-issues.md` ("Status review
(2026-11-26)" at the top, then the root splits section) but do not edit it.

Keep every guard; change no rule about what counts as paid, accepted,
shipped or what stock does. Pure refactors need the existing tests to pass
unchanged (no scenario case edited). Stop at a clean point if an item is much
bigger than expected. Each item first: confirm it is still true at this head.
This batch has a time limit: report within about 50 minutes; finish items in
order and report what is left.

## Items (in this order)

1. **`InboxDeclarationStatus` is type-imported by two engine files from
   `react/`** (`merchant-readiness.ts` ~6, `product-inbox-readiness.ts` ~2):
   move the type to `protocol/messaging` (react re-exports it so nothing else
   changes). Boundaries go down.
2. **`pay-now.ts` is 672 lines**: cut it under 500 with pure helpers that
   return values (the mutable locals the failure branch needs stay in
   `payCheckoutNow`): pre-send guards (returns the connected buyer identity
   or stops), fresh merchant payment terms (profile re-read, Lightning
   address, inbox setup, LNURL metadata), the saved order record builder.
   Leave the order message as is (an owner decision on `pricingQuote` is
   pending). Every `checkout-session.scenario.test.ts` case passes unchanged;
   to confirm the helpers are reached, break a line in each and see a
   scenario fail, then restore.
3. **`protocol/` holds module-level caches besides the verified-event table**
   (root splits; for example `normalizeRelayUrlCache` in
   `protocol/network/relay-url.ts`): list every module-level mutable cache
   under `protocol/` with what it caches, its bound, and whether a stale
   entry could change a result. Change nothing unless one is unbounded (then
   bound it, small change) or could return a wrong result (then report and
   stop for that one).

## Checks (in `/home/exedev/cc-ki21`)

```
REPO=/home/exedev/cc-ki21 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries below 302; api 608.

## Report

Per item: still true? change (files, line counts), test/evidence; the cache
list; root API (unchanged); check tails; anything unsure; the next 5 open
entries you would fix after these.
