# Batch 26: five Devin findings left after the merge (money path)

Work in `/home/exedev/cc-ki26` (git worktree, branch `known-issues-26`, cut
from `main` at 4da9ec1b, which holds the whole stack, #30-#68; `bun install`
done). You never commit, push, stash, reset or switch branches; never start
dev servers or relays (tests and builds are fine; keep ports 3000, 3001,
7777 free); never contact public relays; never spawn agents; never post to
GitHub; never run `api:update` (root API stays at 608); never download
packages or change dependencies; never touch `.github/`. Do not edit
`docs/architecture/known-issues.md` (a docs PR, #70, is changing it; I will
mark these fixed after it merges): list the doc changes you would make in
the report instead. `templates/*/AGENTS.md` you may edit if a rule changes.

Keep every guard. Change no rule about what counts as paid, accepted or
shipped, or what stock does, beyond what an item says. A test per fix with
fail-before evidence (reverse, run, see it fail, restore). "Pinned" means a
case in a `*.scenario.test.ts` asserts today's behaviour: change it only
when the item is exactly that behaviour, and say so. Each item first:
confirm it is still true at this head.

Devin's comments are quoted below; read the code they point at.

## Items, in this order

1. **Price binding: a stale stored rate accepts a fiat order** (Devin on
   #61, `protocol/orders/order-price-binding.ts` ~78). `useBtcUsdRate`
   seeds its data from browser storage and falls back to it on a fetch
   failure; the Orders screen passes it as `pricingRate`;
   `getOrderItemPriceBindingError` converts with `getPriceSats` without
   checking the quote's age. Fix: treat an expired observed rate as
   unavailable before converting a fiat line for a new acceptance (reuse
   `isPricingRateQuoteFresh`; configured/fixed rates keep their behaviour;
   pick the max age from what checkout uses, `CHECKOUT_QUOTE_MAX_AGE_MS`,
   or explain a different choice). Keep: the saved-acceptance replay
   (`fiatQuoteAccepted`) and the merchant's explicit "Accept buyer's price"
   override. Cover a stale stored quote in both acceptance and
   `suggestOrderInvoiceAmountSats` (it should then say "rates not loaded",
   i.e. `unverified`).
2. **Price binding: the 10% fiat allowance rounds down** (Devin on #61,
   ~82): `Math.floor(listed.sats * (1 - TOLERANCE))` lets an 11-sat listing
   accept a 9-sat quote. Use `Math.ceil` (keep the `max(1, ...)`). Test the
   11-sat case (9 refused, 10 accepted).
3. **Invoice suggestion stops at the first unchecked line** (Devin on #61,
   ~138): `suggestOrderInvoiceAmountSats` returns `unverified` at the first
   line with no listing or rate, so a later line's blocker (currency
   mismatch, malformed listing) is never seen; the screen then offers the
   buyer's-price override, and confirmation still refuses. Fix: check every
   line; a blocker anywhere wins over `unverified`; `below_listing` reasons
   keep today's priority. Test: line 1 without a listing, line 2 with a
   currency mismatch -> `below_listing` with the mismatch reason, and
   `paymentPriceBlocker` (in `useMerchantInvoiceForm`) is set, not the
   warning.
4. **Checkout: a wallet balance refresh lifts the low-balance block early**
   (Devin on #60, `react/useCheckoutOffer.ts` ~367). When a known low
   balance or budget starts `useBlockedWalletRefresh`,
   `refreshBalanceState`/`refreshBudgetState` keep the amounts but set
   status `checking`; `getKnownWalletPaymentConstraint` reads only
   `available` amounts, so `deriveCheckoutEligibility` treats the wallet as
   eligible during the refresh and Pay now can send the order. Fix: keep
   the last known block in force while a refresh is pending (until a
   successful refresh clears it); the user sees the existing constraint
   text, with a "checking" note if one exists. Also make sure the saved
   wallet path re-reads limits before publishing if a refresh is pending,
   or explain why the block is enough. Test with a deferred refresh using
   the real eligibility derivation: during the refresh Pay now is not
   offered for that wallet; after a refresh showing enough funds, it is.
5. **Cart: order recovery can remove units the order did not buy** (Devin
   on #60, `platform-web/storage-dexie/shopping-cart-repository.ts` ~780).
   A purchase captured from the in-memory cart (after a failed cart write)
   has no stored batch identity; the queued cleanup removes only the
   ordered units; after a reload, "Continue payment" ->
   `finishAcceptedOrderRecovery` matches by content and can consume the
   remaining or newly added matching units. Devin's example: stored batch 3
   mugs, write fails leaving 2 in memory, order those 2, cleanup leaves 1,
   another tab adds 1, payment stops at the profile check; Continue
   payment consumes both. Fix: give cleanup an order-bound identity used by
   both the queued and the recovery removal (an idempotency key per order),
   so recovery never removes again what the queued cleanup already removed
   for that order and never falls back to content matching for an order
   whose cleanup is tracked. Test Devin's example (fail-before: 2 removed;
   after: 0 more removed). If this needs a bigger change than ~300 lines,
   stop at a clean point and report the design.

## Checks (in `/home/exedev/cc-ki26`)

```
REPO=/home/exedev/cc-ki26 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 300; api 608. Don't grow files already
over 500 lines if you can avoid it (Devin flags the size ratchet); say
which grew and why.

## Report

Per item: still true? cause (file:line), change (files, line counts), what
the user sees, test and fail-before, pinned cases changed; the doc lines you
would add to known-issues.md (Fixed bullets); root API; check tails;
anything unsure.
