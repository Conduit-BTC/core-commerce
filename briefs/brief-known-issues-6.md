# Known issues, batch 6

Work in `/home/exedev/cc-ki6` (git worktree, branch `known-issues-6`, cut from
`known-issues-5` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-5 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never spawn agents; never run
`api:update` (list root names you add or remove and why; I decide); never
download packages or change dependencies. `docs/architecture/` is mine: read
`known-issues.md` ("Status review (2026-11-26)" at the top, and the sections
the items come from) but do not edit it.

Keep every guard; change no rule about what counts as paid, accepted,
shipped or what stock does unless the item is exactly that bug (say so). A
test per fix with fail-before evidence (reverse, run, see it fail, restore);
change "Pinned" cases only when the item is the pinned behaviour, and say so.
If an item needs a product decision, describe the options instead of
guessing. Stop at a clean point if an item is much bigger than expected.

## Items (in this order)

1. **`VITE_LIGHTNING_NETWORK` is not validated** (`packages/core/src/config.ts`
   ~995, ~1201): find what an unknown or misspelt value does (e.g. does it
   fall back to mainnet, mock, or something else?). A typo must never
   silently select a different money mode than intended: fail at start-up
   with a message naming the setting and the allowed values, in the same
   style as the other config errors. Check the templates' `.env*` files and
   `conduit/` use only allowed values.
2. **The seller's "Awaiting invoice" count** (`packages/core/src/react/useMerchantOrders.ts`
   ~338) has no status check, so cancelled and completed orders with no
   invoice are counted. Use the same phase/status rules the rest of the
   seller screens use.
3. **Listing delivery's concurrent relay pairs** (`product-listing-delivery.ts`
   ~52-68, storage step section): pairs run concurrently and the job rejects
   on the first failure while the others keep publishing and writing
   outcomes after the lock is released. Make the job wait for every pair to
   settle before it reports and releases, and keep each pair's outcome.
4. **Paired-deletion repair can never succeed** (`product-staged-repair.ts`
   ~29-35 against `local-product-write.ts` ~580) and **repair compares the
   merchant key exactly** (`product-staged-repair.ts` ~16 against
   `local-product-write.ts` ~575): fix both so a staged deletion repair can
   complete, comparing keys the way the rest of the code normalises them.
5. **`refund_requested` only counts when the merchant signs it**
   (`merchant-order-phase.ts` ~287): find who may send it per the protocol
   and the buyer screens; if a buyer-sent refund request is meant to count,
   make it count (with the same trust checks as other buyer messages); if
   not, report why and leave it.
6. **Pay now's accepted-order failure branch leaves the shipping draft in
   session storage** (`pay-now.ts`): clear it in that branch the same way the
   success path does, only once the order is on a relay.

## Checks (in `/home/exedev/cc-ki6`)

```
REPO=/home/exedev/cc-ki6 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 608 unless you list changes.

## Report

Per item: cause (file:line), change (files, line counts), what the user now
sees (if anything), test + fail-before, pinned cases changed; root API
changes; check tails; anything unsure; the next 5 open entries you would fix
after these.
