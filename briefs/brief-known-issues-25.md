# Batch 25: automatic payment confirmation accepts the order first, with the price check

Work in `/home/exedev/cc-ki25` (git worktree, branch `known-issues-25`, cut from
`known-issues-24` at 0adf5b3a, the top of the stack; `bun install` done).
You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine; keep ports 3000, 3001, 7777
free); never contact public relays; never spawn agents; never post to GitHub;
never run `api:update` (root API stays at 608; `internal.ts` additions are
fine); never download packages or change dependencies; never touch `.github/`.
You may edit `docs/architecture/known-issues.md`,
`docs/architecture/money-path-findings.md` and `templates/sell/AGENTS.md`.

This is a money path. Keep every guard. The owner chose this change; change
nothing else about what counts as paid, accepted or what stock does.

## The problem (found in batch 24, logged as Open in known-issues.md)

Batch 24 (Devin's #59) made acceptance refuse an order line quoting less than
the signed listing price (`protocol/orders/order-price-binding.ts`,
`acceptMerchantOrder` in `engine/merchant/merchant-order-acceptance.ts`).
Confirm payment on an unaccepted order accepts it first
(`confirmMerchantOrderPayment` in `engine/merchant/fulfilment/order-actions.ts`:
`commitMerchantOrderInventory` then `publishAcceptedInventory`), so it is
checked.

The seller app's automatic payment check is not. `useMerchantPaymentAutomation.tsx`
polls the seller's conversations every 30 s,
`getMerchantPaymentVerificationCandidates` (`protocol/orders/merchant-payment-verification.ts`,
`findCandidate`) picks orders in the `verify_payment` / `unpaid_review` queues
with an invoice, `verifyMerchantPaymentCandidates`
(`engine/merchant/merchant-payment-verification.ts`) asks the seller's own
wallet (NWC `lookup_invoice`) whether that invoice settled for the expected
amount, and `publishMerchantWalletPaymentConfirmation` publishes
`status: paid, evidence: merchant_wallet`. Nothing accepts the order: a
pay-now order (the buyer fetched an invoice for its own total from the
seller's Lightning address) quoting 100 sats for a 500,000-sat listing is
marked paid, with no price check and no stock set aside. Batch 24's sub-agent
showed this with a temporary scenario case.

## The owner's choice, option (b)

Before publishing paid for an order not yet accepted on this device, the
automatic check accepts it through the same acceptance Confirm payment uses:
price check (`pricingRate` = the seller's current rate, `buyerQuoteAccepted`
never set by automation), stock set aside, accepted listing published the
same way (`publishAcceptedInventory` or its engine equivalent), no `accepted`
message (as Confirm payment). Then it publishes paid as today.

When acceptance refuses (price below the listing, rate missing for a fiat
line, insufficient stock, deleted product, malformed order, anything), the
check does not publish paid. The order stays for the seller, whose Confirm
payment dialog then shows batch 24's warning or blocker. The check must not
retry a refused order every 30 s forever with noise: retry when the inputs
can change (for example the rate becomes available), or remember the refusal
for that evidence key for the session; your call, explain it. The seller
must be able to see why an order whose payment settled was not confirmed
automatically: reuse the run's existing message or the order's existing
notices; one plain sentence, no new screen.

Already accepted orders (accepted on this device, or the replay path) keep
today's behaviour: publish paid only.

## Things to work out and report

1. **Products and rate.** The automation has no `MerchantOrderScope`. Find
   the cleanest way to give acceptance what it needs (the listings for the
   order's lines, the rate): how `commitMerchantOrderInventory` and
   `useMerchantOrders` get them today, and whether an engine-level function
   can do accept-then-publish for one order without the screen's scope. Do
   not duplicate the acceptance logic; share it.
2. **Locks and races.** The screen's order actions run under `scope.lock`
   (`runExclusiveOrderAction`); the automation runs in the background. What
   happens when the seller accepts or confirms the same order while the
   automation accepts it? Acceptance replays by order id; make sure there is
   one acceptance, one stock debit, one listing publish, and no duplicate
   paid message. A test for the race if it can happen.
3. **Signing in the background.** Publishing the accepted listing needs a
   signature. The paid message uses `signerInteraction: "background_external"`.
   Check how the listing publish signs and whether a background pass may
   sign it (extension and remote signers). If it cannot sign now, the
   acceptance stays saved locally and the existing "Accepted inventory is
   saved on this device" retry publishes it later; say which happens and
   whether paid should wait for the listing publish (Confirm payment's order
   of steps is the reference).
4. **Account and authority.** Keep `assertCurrentAuthority` / the auth
   generation checks around every new step.

## Tests

- Scenario (`tests/merchant-order-fulfilment.scenario.test.ts` or
  `tests/payment-evidence.test.ts`, wherever automatic confirmation is
  already exercised):
  - honest pay-now order, settled invoice: accepted once, stock 5 → 3,
    listing published, paid published once;
  - quote below the listing, settled invoice: no paid message, no acceptance,
    no stock row; then the seller's Confirm payment with `buyerQuoteAccepted`
    accepts it at the buyer's price (batch 24's path still works);
  - already accepted order: paid only, no second debit;
  - insufficient stock: no paid message, the order left for the seller;
  - the race in item 2, if it can happen.
- Each new behaviour fails with the source change reverted (show the
  fail-before for the low-quote case and the honest case at least).
- "Pinned" means a case in a `*.scenario.test.ts` asserts today's behaviour:
  a pinned case that asserts automatic paid without acceptance is exactly
  this change; update it and say which.

## Docs

- `known-issues.md`: mark the batch 24 Open row and bullet ("Security:
  auto-confirmed pay-now order skips the price check") Fixed (known-issues-25),
  move the row to Completed under a batch 25 row, add a "Fixed
  (known-issues-25)" bullet in the status review, log anything new you find,
  fix the totals line.
- `money-path-findings.md`: the batch 24 note saying automatic confirmation
  still skips the check: update it.
- `templates/sell/AGENTS.md`: the price-binding rule from batch 24: add that
  automatic payment confirmation accepts first and leaves refused orders to
  the seller, if it fits in a sentence.

## Checks (in `/home/exedev/cc-ki25`)

```
REPO=/home/exedev/cc-ki25 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 300; api 608. Stop at a clean point and
report if this grows much past ~800 changed lines (tests excluded).

## Report

Design (items 1-4, with file:line), per file what changed and line counts,
tests with fail-before, pinned cases changed, what the seller now sees when
an automatic confirmation is refused, root API (must be unchanged), check
output tails, anything unsure, and what a manual run with a real seller
wallet (NWC with `lookup_invoice`) should check.
