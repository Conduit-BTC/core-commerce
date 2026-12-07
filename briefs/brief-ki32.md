# Batch 32: money and orders (owner decisions of 2026-12-02 + two Devin findings)

Work in `/home/exedev/cc-ki32` (branch `known-issues-32`, from main at
dd795d6a; `bun install` done). Rules: never commit, push, stash, reset or
switch branches; never touch the index; no dev servers or relays (keep ports
3000/3001/7777 free); no public relays; no agents; no GitHub posts; no
`api:update` (root API stays 608 names; if a change seems to need a root
export, stop and report); no dependency changes; no `.github/`; do NOT edit
`docs/architecture/known-issues.md`, `decisions-log.md` or
`money-path-findings.md` (a separate docs PR, #83, holds them; read them
from `/home/exedev/cc-docs3` for the item details). Every behaviour change
needs a test that fails before it (show the failure); use large finite
timer values, never Infinity. Keep changes small and in the layer that owns
the rule (protocol rules in `protocol/`, effects in `engine/`, screens in
`templates/`). Templates copy into `conduit/` apps only via the existing
scripts; run `bun run conduit:check`.

Details for each item are in `/home/exedev/cc-docs3/docs/architecture/`
(`known-issues.md` rows starting "Decided:", `money-path-findings.md`
checklist rows and their sections, `decisions-log.md` 2026-12-02 rows).

## 1. D1: no second invoice while the last one sent can still be paid (money path)

`canMerchantIssueOrderInvoice` (`protocol/orders/merchant-order-phase.ts`
~178) ignores "invoice already sent", so the seller app offers a new
invoice after a reload or from another device and a buyer could pay twice.
Owner's choice: block a new invoice while the last invoice sent for the
order can still be paid (not expired by its BOLT11 expiry, order not paid,
not cancelled); allow one after it expires; Resend of the existing invoice
keeps working. The rule must use what the order's message history says was
sent (so it holds on another device and after reload), not only local
state. Show the seller why the button is unavailable and when it frees up
(e.g. "An invoice was sent and can still be paid until 14:05. Resend it, or
wait until it expires."). Trace every path that issues an invoice
(seller Orders panel, any automatic path) and apply the rule in one place.
Tests: sent-and-unexpired blocks; expired allows; paid/cancelled unchanged;
resend still allowed; a second device (history only) blocks.

## 2. D4: a saved "paid" update whose send failed is retried as saved (money path)

`engine/merchant/merchant-order-publish.ts` ~184 refuses the retry with
"has different tags from this update" when the seller app's identity labels
changed between the save and the retry. Owner's choice: send the saved
message exactly as it was saved (old labels included): one paid message, no
new signature, no duplicate. Keep every other refusal (a different order,
different status, different content) as it is: only the label/tag
difference that comes from the app's own identity labels is accepted. Say
precisely which tags count as "app labels". Tests: labels changed → the
saved message is sent unchanged, once; a real content/status mismatch still
refuses.

## 3. D3: show the wallet's own code on the "unclear" payment screen

When a wallet answers a payment with an error code the app doesn't map, the
payment shows "unclear". Owner's choice now: show the wallet's code (and
message, if short and safe to show) on that screen, so the next paid run
can capture the real empty-wallet code. Don't change how any code is
classified. Test: an unknown NWC error code appears in the unclear state's
text/view model.

## 4. D5: the price quote goes in neither order flow

The pay-now order message carries `pricingQuote`; order first doesn't. No
Conduit seller screen reads it (the seller checks prices against the
listing and its own rate). Owner's choice: send it in neither. Remove it
from the pay-now order message (`engine/shop/checkout-session/pay-now*.ts`,
`engine/runtime/order-relay-delivery.ts`, `protocol/checkout/model.ts`),
keep reading older orders that carry it (parsing must still accept it), and
keep coordinated shipping out of the message. Check the seller side and
the price-binding code never needed it (state what you checked). Tests: a
pay-now order message has no quote; an old order message with a quote
still parses and shows the same.

## 5. Devin #77: Orders' retry says why a payment was blocked (money path)

When the address check returns `current_profile_unheld`,
`retryBuyerOrderPayment` (`engine/shop/order-tracking/payment-actions.ts`
~171-212) falls through to the retry service and drops its error, so no
payment starts (safe) but the buyer isn't told why. Show the existing
message ("The merchant's newest profile could not be read from relays.
Check the merchant's payment address on Orders before retrying. No payment
was attempted.") the way the other blocked states are shown. Check whether
other statuses are dropped the same way. Test: the retry with an unheld
frontier shows that message and calls no wallet.

## 6. Devin #82: the mock-mode invoice test sets the network

`tests/merchant-invoice.characterization.test.ts` ~656 changes the
invoice generator's mock flag, not the configured Lightning network, so
regtest acceptance and mainnet rejection in mock mode are untested. Set the
configured network the way mock mode really does and test both. Test-only
unless it finds a bug (then report it before fixing).

## Checks and report

`REPO=/home/exedev/cc-ki32 ~/core-commerce-tools/gate.sh fast`,
`bun run typecheck:tests`, `bun run template:check`,
`bun run conduit:check`, eslint and prettier on touched files. Report per
item: the change, files, tests with fail-before output, anything you chose
not to do and why; the diff stat; check tails; and one line per item for
the known-issues/money-path update (what is now fixed, anything new to log).
