# Known issues, batch 7: storage and delivery durability

Work in `/home/exedev/cc-ki7` (git worktree, branch `known-issues-7`, cut from
`known-issues-6` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-6 are in; `bun install`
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

1. **Each pending stock delivery store has its own in-memory fallback**
   (`product-stock-store.ts` ~549; separate instances in
   `product-publishing.ts` ~1032, ~1166 and checkout-session `scope.ts` ~47):
   when storage is unavailable, publish, repair and Orders do not share one
   fallback, so a pending stock delivery recorded by one is invisible to the
   others. Share one fallback per merchant (module-level or injected), so
   they agree.
2. **Deletion delivery drops a non-ACK outcome when its lease is lost
   mid-run** while the attempt is counted, and the backoff stops applying
   (storage step section; `product-deletion-delivery-job.ts` and its
   repository). Keep the outcome and the backoff consistent with the attempt
   count.
3. **An order delivery retry that finds no admissible relay still takes the
   lease and counts a retry** (storage step section; order relay delivery).
   Do not take the lease or count a retry when there is nothing to send to;
   report the reason instead.
4. **`CommerceInboxStore.deleteRecords` writes tombstones and records
   outside a transaction, for any author passed** (`commerce-inbox-store.ts`
   ~552-572): make it one transaction and check the author is the store's
   own account (or whatever the callers' contract is; read them).
5. **The outbox insert race with a different plan surfaces Dexie's raw
   `ConstraintError`** instead of the "different immutable intent" error
   (`product-listing-delivery.ts` ~452-458): map it to the intended error.

## Checks (in `/home/exedev/cc-ki7`)

```
REPO=/home/exedev/cc-ki7 /home/exedev/core-commerce-tools/gate.sh fast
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
