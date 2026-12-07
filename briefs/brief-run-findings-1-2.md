# Paid-run findings 1 and 2: the stuck receipt step, and Send order failing silently

Work in `/home/exedev/cc-fixes` (a git worktree on branch `run-findings`, cut
from `main` at `bb2889e0`, `bun install` done). Never touch the main checkout
`/home/exedev/github/conduit/core-commerce-analysis/core-commerce` (a recording
runs from it). You never commit, push, stash, reset or switch branches; never
start dev servers or relays (unit/scenario tests and builds are fine); never
spawn agents; never run `api:update` (list root names you add or remove and
why; I decide); never download packages. `docs/architecture/` is mine: do not
edit it. This is the checkout and order path: be exact, keep every existing
guard, and show fail-before evidence for each fix (reverse it, run the test,
see it fail, restore).

## Context: the owner's real-payment run on 2026-11-25

Apps and a generated shop + seller template pair, real Lightning, a local
relay. Every check passed (pay now, merchant invoice confirmed automatically by
the seller's wallet, decline/accept/cancel/reopen stock, ship and complete).
Two defects the owner wants fixed now:

### Finding 1: "Sending receipt to merchant" never finishes

On the shopper's order page (`apps/market/src/routes/orders.tsx`, timeline copy
in `apps/market/src/lib/order-view.ts`, `receipt` step around line 133), after a
real payment the timeline shows "Payment sent: complete", "Sending receipt to
merchant: IN PROGRESS" (spinner), "Merchant confirmation: complete",
"Fulfillment: complete", "Complete: complete", and "Paid: confirmed by the
merchant's wallet". It stays in progress forever, on every order tonight, both
for "Hold to zap out" (pay now, NWC wallet in the shop) and for a merchant
invoice paid from the shop's connected wallet. `docs/architecture/known-issues.md`
already lists the mock-mode version (search "Sending receipt to merchant").

Find out which is true, with evidence from the code (and a scenario test):
(a) the buyer app does send the receipt (payment proof) but never records its
delivery, so the step never completes; or (b) it never sends one in these flows
(for example because the merchant's wallet confirmation arrives first, or the
flow has no receipt), so the step should not be shown as pending. Then fix it
so the timeline tells the truth: a delivered receipt shows complete; a receipt
that is not needed or not sent once the merchant has confirmed payment must not
spin (complete with honest wording such as "The merchant confirmed the payment
from its wallet", or hidden; pick one and say why). Never claim a receipt was
delivered when it was not. Do not change what counts as paid or any payment or
stock rule. Also cover the case in known-issues where the buyer never paid
(mock mode, merchant confirmed by hand): no "Payment sent" claim is in scope
only if the same code path decides it; say what you found either way.

### Finding 2: Send order can fail with no message

In the template shop the owner pressed "Send order" several times; nothing
happened and no message appeared (the page seemed to refresh). The browser
console showed "Firefox can't establish a connection to ws://127.0.0.1:7777"
(the owner's SSH tunnel to the relay was half broken). After fixing the tunnel
it worked. When I block every relay connection before checkout, the page does
show "Product availability could not be checked because no relay responded";
so the owner's case went another way, most likely a half-working relay (some
connections up, others failing or hanging).

`placeCheckoutOrder` in
`packages/core/src/engine/shop/checkout-session/place-order.ts` returns
silently in several places: `!selectedMerchant || !selectedPurchase ||
checkoutItems.length === 0`, `!signedBuyerPubkey`, `!buyerIdentity`,
`paymentInFlightRef.current`. `payCheckoutNow` (`pay-now.ts`) has the same
pattern. And any awaited relay step (`ensureBuyerPrivateInbox`, availability
checks, the order publish) can wait with no visible state if a relay hangs.

Fix so a press on Send order (and on Hold to zap out) always ends in one of:
the order page, a visible message next to the button (the screen's existing
error slot `setError` / the `checkout.tsx` error area; check where it renders
and that it is near the button), or a visible in-progress state that itself
ends. Concretely: every silent return gets a short, specific message (no
message only where the button is disabled for the same reason, or where a send
is genuinely already in progress and the button shows that); relay steps that
can hang get a time limit after which the buyer sees "Couldn't reach a relay;
the order was not sent. Check your connection and try again." But a time limit
must never cause a second order: if the order event may already have been
handed to a relay, it must go through the existing staged-order recovery path
("Order delivery was not confirmed ... do not create another order"), never a
fresh retry. Read how `orderRelayDelivery`, `forgetCheckoutOrderAttempt`,
`shouldPreserveCheckoutOrderAttempt` and the recovery fence work before
choosing where a timeout may apply; state exactly which awaits get a limit,
the value, and why a duplicate order is impossible. Use the repo's existing
timeout helpers if any (search before adding one).

## Tests

Scenario tests in the repo's existing style (`tests/*.scenario.test.ts`, the
checkout and buyer-order tests): for finding 1, the timeline for a paid order
confirmed by the merchant's wallet with and without a delivered receipt; for
finding 2, each formerly silent return now sets a message, a hanging relay
step ends with the message and no order attempt is left un-fenced, and a hang
after the order was handed to a relay ends in the recovery message, not a
retry. Fail-before for each.

## Checks (in `/home/exedev/cc-fixes`)

```
REPO=/home/exedev/cc-fixes /home/exedev/core-commerce-tools/gate.sh fast
bun run template:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 608 unless you list changes.

## Report

Per finding: the cause (with file:line), what changed (files, line counts),
the wording shown to the buyer, tests and fail-before evidence; for finding 2
the list of former silent returns and what each now does, which awaits got a
time limit and why no duplicate order is possible; root API changes if any;
gate and template:check tails; anything unsure.
