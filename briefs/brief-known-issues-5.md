# Known issues, batch 5: order money and delivery correctness

Work in `/home/exedev/cc-ki5` (git worktree, branch `known-issues-5`, cut from
`known-issues-4` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-4 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never spawn agents; never run
`api:update` (list root names you add or remove and why; I decide); never
download packages or change dependencies. `docs/architecture/` is mine: read
`known-issues.md` ("Status review (2026-11-26)" at the top, and the sections it
names) but do not edit it.

This batch is the money and order-delivery path. Be exact. Keep every guard;
never let a change create a second order, a second payment, or mark anything
paid/accepted/shipped that the current rules would not. A test per fix with
fail-before evidence (reverse, run, see it fail, restore). Where a "Pinned"
test asserts today's buggy behaviour, change that case and say so. If a fix
needs a product decision, describe the options instead of guessing. Stop at a
clean point if an item turns out much bigger than expected, and report what is
left.

## Items

1. **Order summary units and state** (`packages/core/src/protocol/orders/order-summary.ts`
   ~199-205, ~233, ~290-296): `invoiceAmount` falls back from sats to msats
   to the raw amount, mixing units; `accepted` and `paymentConfirmed` stay
   true after a cancellation; currency defaults to USD. Fix the unit mixing
   (one unit, explicit conversion), make the flags reflect a cancellation the
   way the order status rules already do (find them; do not invent a new
   rule), and check where the USD default is used and whether it can show a
   wrong currency to a user (fix if so, else report).
2. **Pay-now failure after relay acceptance** (checkout screen section in
   `known-issues.md`, pinned T1 in `tests/checkout-session.scenario.test.ts`
   or the checkout tests): after a relay accepted the order, pay-now's
   failure branch consumes the cart and opens Orders but neither clears the
   recovery marker nor starts payment. Decide from the code what the correct
   end state is (the order exists on a relay: the buyer must be able to pay
   it from Orders, and checkout must not offer a second order), and make it
   so. Read batch 1's checkout hand-off tracking (`trackCheckoutHandOff` in
   `checkout-session/order-attempt.ts`) and the relay time-limit staging
   rules (`relay-time-limit.ts`) first; do not weaken them.
3. **Order delivery durability** (storage step section): `recordPrivateDelivery`
   does not check that the caller still holds the delivery claim; a first leg
   with no acknowledgement releases the claim for the whole job; an exact
   replay with no acknowledgement overwrites the saved delivery (see
   `commerce-inbox-delivery-repository.ts` ~84-101 and
   `private-message-delivery.ts` ~160). Fix each so a stale or concurrent
   writer cannot overwrite or release another's claim, and a replay with no
   acknowledgement never erases a saved acknowledged outcome.

If time allows after these three (only then), also: 4. a relay that accepts
an order after the 60 s checkout limit: the buyer's own copy and the
companion notice are not started; find whether the late acceptance is
recorded anywhere a later pass could pick up, and if a small, safe fix
exists, make it; otherwise describe it.

## Checks (in `/home/exedev/cc-ki5`)

```
REPO=/home/exedev/cc-ki5 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 608 unless you list changes.

## Report

Per item: cause (file:line), change (files, line counts), what the user now
sees (if anything), test + fail-before, pinned cases changed; root API
changes; check tails; anything unsure; what is left.
