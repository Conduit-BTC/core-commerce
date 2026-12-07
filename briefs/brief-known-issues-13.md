# Known issues, batch 13: timeouts, shared entries, duplicate helpers, small leftovers

Work in `/home/exedev/cc-ki13` (git worktree, branch `known-issues-13`, cut from
`known-issues-12` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-12 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never spawn agents; never run
`api:update` (list root names you add or remove and why; I decide); never
download packages or change dependencies. `docs/architecture/` is mine: read
`known-issues.md` ("Status review (2026-11-26)" at the top, then the bullets
the items quote) but do not edit it.

Keep every guard; change no rule about what counts as paid, accepted,
shipped or what stock does. A test per behaviour fix with fail-before
evidence (reverse, run, see it fail, restore); pure merges and dead-code
removals need no new test but the existing tests must pass. If an item needs a
product decision, describe the options instead of guessing. Stop at a clean
point if an item is much bigger than expected. Each item first: confirm it is
still true at this head; if it is already fixed or gone, say so and move on.

## Items (in this order)

1. **`waitForZapReceipt` can run about 3.5 s past its timeout**
   (`packages/core/src/engine/wallet/lightning-network.ts` ~67; known-issues
   ~559, read the full bullet, it names a second problem too). Make the wait
   end at its deadline (every inner wait bounded by the time left) and fix
   the second problem if it is a real bug. Callers: `order-payment-service.ts`
   ~685 and `react/useProjectTipReceipt.ts`. Do not change what counts as a
   receipt or as paid.
2. **`getOrderStatusDisplay` returns the shared display-table entry by
   reference** (`protocol/orders/order-status.ts` ~400): a caller that
   mutates the result changes every later display. Return a copy (or freeze
   the table, whichever is smaller and type-safe); test that mutating a
   result does not change the next call.
3. **`getPaidInvoiceConfirmationRumor` turns every validation failure into
   "Saved ..."** (`engine/merchant/merchant-order-publish.ts` ~142; known-issues
   ~569, read the bullet): keep the distinct reasons so the caller and the
   screen get an accurate error. Same error classes the rest of the file
   uses.
4. **Duplicate helpers** (known-issues ~468, ~483, ~524, ~594; "Next to fix"
   in the status review): the pubkey normalisers, timestamp assertions,
   `uniqueStrings` (two left, in `protocol/shipping/cached-shipping-tombstone.ts`
   and `protocol/catalog/cached-product-tombstone.ts`, with different
   behaviour), `getTagValue` copies, and the clone / signed-event comparison
   copies across the account-network, catalog, shipping, kernel and
   relay-list files. Merge copies whose behaviour is identical into one
   place that the boundary rules allow (`bun run check:boundaries`; a
   protocol-level helper belongs under `protocol/`). Where two copies differ,
   check each caller needs its version; if they do, give them names that say
   what they do instead of merging; if a caller's difference is a bug, say so
   and stop for that one. List each merge (old sites → new site).
5. **Small leftovers** (each still to be confirmed at this head):
   - `buildDefaultZapContent` ignores two of its parameters
     (`protocol/checkout/checkout-payment.ts` ~376; known-issues ~356): drop
     the unused parameters from the signature and its callers, unless one
     should be used (then say so).
   - The last return of `parseOrderMessageRumorEvent` is unreachable
     (`protocol/orders/order-message.ts` ~348; known-issues ~544).
   - `decodeCommerceMessageRumor` guards `rumor.tags ?? []` one line after
     it already checked (`protocol/messaging/commerce-message-codec.ts` ~243;
     known-issues ~554).
   - `getMerchantOrderDeliveryRecipients` has no production caller
     (`protocol/orders/merchant-order-delivery.ts` ~31, exported from
     `internal.ts` ~356; known-issues ~568): remove it and its tests if
     truly unused (grep templates, conduit, scripts, tests).
   - A comment in `runOrderPaymentInternal` is cut off mid-sentence
     (known-issues ~359): finish it from what the code does.
   - `packages/ui/src/components/Skeleton.tsx` is not formatted (prettier).
   - The relay-map banner prints to the console in production builds
     (known-issues ~426): print it only in dev builds (`import.meta.env.DEV`
     or however the codebase already gates dev-only logs).

## Checks (in `/home/exedev/cc-ki13`)

```
REPO=/home/exedev/cc-ki13 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 608 unless you list changes.

## Report

Per item: still true? cause (file:line), change (files, line counts), what
the user now sees (if anything), test + fail-before; root API changes; check
tails; anything unsure; the next 5 open entries you would fix after these.
