# Batch 24: port Devin's PR #59 (order price binding) onto the stack tip

Work in `/home/exedev/cc-ki24` (git worktree, branch `known-issues-24`, cut from
`known-issues-23` at 6e812462, the top of the stack; `bun install` done).
You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine; keep ports 3000, 3001, 7777
free); never contact public relays; never spawn agents; never post to GitHub;
never run `api:update` (root API stays at 608; `internal.ts` additions are
fine); never download packages or change dependencies; never touch `.github/`.
You may edit `docs/architecture/known-issues.md` and `templates/sell/AGENTS.md`
as item 3 says.

## What #59 is

Devin's PR #59 (security finding, medium): a buyer could quote a
500,000-sat product at 1 sat; acceptance reserved stock and the seller's
invoice was pre-filled from the buyer's subtotal. It is based on the old main
(dd3d156c, before the inversion and batches 1-23). Its final head is the local
ref `pr59` (9531d979). Read it whole:

```
git -C /home/exedev/github/conduit/core-commerce-analysis/core-commerce diff dd3d156c pr59
gh pr view 59 --repo Conduit-BTC/core-commerce   # the description, read only
```

What it does: new `protocol/orders/order-price-binding.ts`
(`getOrderItemPriceBindingError`, `getOrderSubtotalBindingError`,
`suggestOrderInvoiceAmountSats`); `acceptMerchantOrder` checks subtotal and
each line before inventory recovery (`pricingRate`, `buyerQuoteAccepted`);
`MerchantOrderScope.pricingRate`; `commitMerchantOrderInventory` and
`confirmMerchantOrderPayment` take `{ buyerQuoteAccepted }` (only the payment
confirmation passes it, after a dialog warning); invoice prefill only when the
order is bound, never over an edit; `invoicePriceWarning`,
`paymentPriceWarning`, `paymentPriceBlocker` shown on the seller Orders screen;
tests in `merchant-order-acceptance.characterization.test.ts` and one scenario
case in `tests/merchant-order-fulfilment.scenario.test.ts`.

## What moved since

- `apps/merchant/src/routes/orders.tsx` is now
  `templates/sell/src/routes/orders.tsx` (check whether `conduit/` overrides
  anything on that screen; `bun run conduit:check` must pass).
- The invoice form state left `useMerchantOrder.ts` for
  `packages/core/src/react/useMerchantInvoiceForm.ts` (`resetInvoiceForm`
  still pre-fills `order.subtotal`). Put #59's prefill rule (bound only, once
  per selection, never over an edit, `invoicePriceWarning`) where the form now
  lives, keeping the hooks under 500 lines.
- Batch 22 offers "Confirm payment received" on an accepted order before any
  invoice (`order-status.ts` `getMerchantOrderActions`); batch 23 re-reads
  product tombstones inside the acceptance transaction
  (`merchant-inventory.ts`, `productDeletionEvidenceKey`). Keep both.
- `order-actions.ts`, `merchant-order-acceptance.ts`, `scope.ts` and the
  test fixtures may have changed shape; port the intent, not the hunks.

## Items

1. **Port #59** with its behaviour unchanged: same rules, same messages, same
   override path (Confirm payment only; ordinary acceptance still enforces the
   listing price; `retryMerchantAcceptancePublication`'s replay path must keep
   working with `products: []`). Bring over all of Devin's tests, adapted;
   each must fail with the source fix reverted (show that for the core
   acceptance test and the scenario case at least). Credit Devin in the report
   (I put it in the commit: "Ported from #59 by Devin").
2. **Check against today's stack** and report, without changing behaviour
   unless it is a plain bug:
   - every caller of `acceptMerchantOrder` / `commitMerchantOrderInventory`
     at this head (pay-now auto-confirmation, NWC receipt paths, the payment
     automation hook): does any accept without `pricingRate` and so refuse
     a fiat order it accepted before? If so, say which and propose.
   - the confirm-before-invoice action from batch 22 on an accepted order:
     no binding runs (already accepted); confirm with a test or reasoning.
3. **Docs**:
   - `known-issues.md`: add a "Fixed (known-issues-24)" bullet (ported from
     #59, credit Devin) in the status review, a Completed row for batch 24,
     and Open rows (plus bullets in the right section) for:
     (a) order-level `shippingCostSats` is still buyer-supplied (a buyer can
     send 0 shipping and the subtotal check and prefill accept it; fixing it
     needs a seller-side shipping-options read);
     (b) invoice prefill is blank for orders whose products fall outside the
     100-product order-products lookup;
     (c) after a seller raises a fiat listing, an accepted order's prefill is
     blank (the saved acceptance keeps the sats quote, not the listing price
     used);
     (d) the order-products query can lag a listing edit, so
     `paymentPriceBlocker` may be stale until Orders is refreshed.
     Fix the totals line.
   - `templates/sell/AGENTS.md`: one short rule that acceptance binds order
     lines to the signed listing price and that the invoice amount is not
     pre-filled from an unbound buyer quote, if the guide covers acceptance or
     invoices (it has confirmation rules from batch 23).

## Checks (in `/home/exedev/cc-ki24`)

```
REPO=/home/exedev/cc-ki24 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 300; api 608.

## Report

Per file: what was ported and how it was adapted; tests with fail-before;
pinned cases changed (and why); item 2 findings; root API (must be
unchanged); check output tails; anything unsure.
