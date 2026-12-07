# Known issues, batch 11: retry backoff and stock-path reads

Work in `/home/exedev/cc-ki11` (git worktree, branch `known-issues-11`, cut from
`known-issues-10` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-10 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never spawn agents; never run
`api:update` (list root names you add or remove and why; I decide); never
download packages or change dependencies. `docs/architecture/` is mine: read
`known-issues.md` ("Status review (2026-11-26)" at the top, and the storage
step section) but do not edit it.

Keep every guard; change no rule about what counts as paid, accepted,
shipped or what stock does. A test per fix with fail-before evidence
(reverse, run, see it fail, restore). If an item needs a product decision,
describe the options instead of guessing. Stop at a clean point if an item is
much bigger than expected.

## Items (in this order)

1. **Backoff for a delivered listing's remaining relay pairs** (follow-up to
   batch 10's `isDeliveringState` change in `product-listing-delivery.ts`
   and the Dexie `listUndelivered` in `product-listing-outbox-repository.ts`):
   a delivered job now keeps retrying pairs that missed it, with no backoff
   or cap, every 30 s per listing, so a relay that stays down (or is no
   longer allowed) is hit for every delivered listing on every pass. Add an
   exponential backoff per pair (follow the deletion outbox's backoff in
   `product-deletion-delivery.ts`, reuse its helper if there is one) and a
   cap after which a delivered job's missed pair is treated as settled
   (still visible as not delivered to that relay if any screen shows it). A
   relay that is no longer allowed must not make the job due at all. Partial
   (not yet delivered) jobs: keep today's behaviour unless the same backoff
   clearly applies; say what you chose.
2. **`acceptMerchantOrder`** (`merchant-order-acceptance.ts` ~200-246) runs
   the tombstone query once per order item and reads each product row three
   times, two of them outside a transaction. This is next to the stock path:
   read what the acceptance decision needs once, inside the transaction that
   reserves stock (or verify outside and re-check unchanged inside, as the
   other repositories do), without changing what stock acceptance reserves
   or when it refuses.
3. **Two checks that can never fire:** "belongs to another account" in
   `retryPrivateDeliveries` and the heartbeat's lost flag. Either make each
   reachable as intended (if the intent is clear and safe) or remove the dead
   branch; say which and why.

## Checks
(in `/home/exedev/cc-ki11`)

```
REPO=/home/exedev/cc-ki11 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 608 unless you list changes.

## Report

Per item: cause (file:line), change (files, line counts), what the user now
sees (if anything), test + fail-before; root API changes; check tails;
anything unsure; the next 5 open entries you would fix after these.
