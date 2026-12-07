# Known issues, batch 4

Work in `/home/exedev/cc-ki4` (git worktree, branch `known-issues-4`, cut from
`known-issues-3` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-3 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never spawn agents; never run
`api:update` (list root names you add or remove and why; I decide); never
download packages or change dependencies. `docs/architecture/` is mine: read
`known-issues.md` ("Status review (2026-11-26)" at the top) but do not edit
it. Order, payment and cart paths: keep every guard, change no rule about what
counts as paid, accepted, shipped or what stock does; a test per fix with
fail-before evidence (reverse, run, see it fail, restore).

## Fix these

1. **One failed background inbox read keeps "Some recent order updates may be
   missing" up until a manual Retry.** In `packages/core/src/react/useCommerceInbox.ts`
   (~24-27, ~166-170) a later successful read never clears `failure`; only
   `run()` does. A later complete read must clear it; a still-failing or
   partial read must keep it.
2. **The seller Orders page has no first-read hold.** Batch 1 added
   `firstReadRunning` / the opening hold for the buyer Orders page
   (`engine/runtime/protected-read-state.ts`, `react/useBuyerOrders.ts`);
   `react/useMerchantOrders.ts` (~221) passes none, so the notice can show
   while the seller's first read runs. Apply the same rule there.
3. **After a failed cart write, a purchase removes the bought lines only in
   memory,** so they come back after a reload
   (`platform-web/storage-dexie/shopping-cart-repository.ts`, memory-only
   mode ~379, ~403-446). Find the safest behaviour: retry the durable write
   when storage works again, or make the purchase removal durable in some
   other way, without ever losing lines the user did not buy. Say what you
   chose and why.
4. **The two seller Lightning-address normalisers differ:** the readiness
   status can say "match" for an address that invoicing then rejects. Find
   both (search `normalizeLud16` and the readiness/status code), make them
   one rule (the stricter, validating one), and test an address the old pair
   disagreed on.
5. **`installCheckoutIntentPurchase` returns "unchanged"** after it refreshed
   the line snapshots and raised the revision
   (`shopping-cart-repository.ts` ~612-655). Return the result that matches
   what it did; check what callers do with "unchanged" vs the other results
   and that the checkout-link path (batch 3 changed `cart-model.ts` there)
   still behaves.

If an item is fixed already or not reproducible, say so with evidence; if one
needs a product decision, describe the options.

## Checks (in `/home/exedev/cc-ki4`)

```
REPO=/home/exedev/cc-ki4 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 608 unless you list changes.

## Report

Per item: cause (file:line), change (files, line counts), what the user now
sees, test + fail-before; root API changes; check tails; anything unsure; the
next 5 open entries you would fix after these (from `known-issues.md`'s open
list, money and correctness first).
