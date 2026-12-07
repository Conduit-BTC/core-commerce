# Known issues, batch 22: findings from the paid run (2026-11-30)

Work in `/home/exedev/cc-ki22` (git worktree, branch `known-issues-22`, cut from
`known-issues-21` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-21 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine; ports 3000, 3001 and 7777 are in
use by a live run, do not touch them); never contact public relays; never spawn
agents; never run `api:update` (the root API must stay at 608; if a change
seems to need a root name, find another way or stop and report); never
download packages or change dependencies; never touch `.github/`.
`docs/architecture/` is mine: read `known-issues.md` but do not edit it.

Keep every guard; change no rule about what counts as paid, accepted, shipped
or what stock does, except item 2, which the owner asked for. A test per
behaviour fix with fail-before evidence (reverse, run, see it fail, restore).
"Pinned" means a case in a `*.scenario.test.ts` asserts today's behaviour:
change a pinned case only when the item is exactly that behaviour, and say so.
Each item first: confirm it is still true at this head.

## Items (in this order)

1. **The buyer's "Report payment to merchant" step is easy to miss.** The
   owner, in the paid run: "I nearly missed the 'Report payment to merchant'
   button, its barely visible, below the very 'Pay with external wallet' and
   bright cash app green button ... the other buttons should not take over so
   much space. It can be very confusing to the user because they may not be
   aware that they need to 'report the payment to merchant' after manual
   payment. I would make the button bright Yellow or flashing signal that
   their buyer's step is not done."
   Where: `templates/shop/src/components/ExternalWalletPanel.tsx` (~241-290,
   the `onMarkPaid` section) and `packages/ui/src/components/InvoicePayment.tsx`
   (the Cash App / wallet / copy / QR buttons). Find every screen that shows
   this panel or offers a manual (external wallet) invoice, including the
   checkout screen's "Show invoice for manual payment" path, and make sure the
   report step is visible there or clearly pointed to.
   Change:
   - Present the panel as two steps when the report button is offered:
     "1. Pay the invoice" (the payment options) and "2. Tell the merchant you
     paid" (the report button and its existing caution text, wording may be
     tightened but keep "the merchant still verifies settlement").
   - The report button: a filled, high-contrast attention style built on the
     theme's `--warning` token (yellow in the default theme; check light and
     dark themes and the Conduit overlay), with a small "not done yet"
     indicator (for example a pulsing dot or badge). Any animation must stop
     under `prefers-reduced-motion: reduce`; no full-button flashing.
   - Make the payment option buttons compact (smaller height, the Cash App
     button no longer full-width bright green: an outline/secondary style with
     its icon is fine) so they do not dominate. `InvoicePayment` is in the
     shared `ui` package: if other screens use it, add a prop (for example
     `compact`) rather than changing their look; if only this panel uses it,
     change the default.
   - Once the report has been sent, the step shows as done (the existing state
     after reporting; do not invent a new one).
   Behaviour (when the button appears, what it does) stays exactly as today.
   Update the shop template's `AGENTS.md` line ~92 if the wording changes.
   Test: a component test (`packages/core/tests/support/render-hook.ts` style,
   or the existing component test setup if there is one) that the step 2
   section and button render with the attention style when `onMarkPaid` is
   given and not otherwise. Run `bun run template:check` and `conduit:check`.

2. **The seller cannot mark an accepted order paid before sending an
   invoice.** The owner: "when the merchant confirms the order, the page is
   asking the merchant to send the invoice AGAIN which they should not do
   because it was already paid, there should be an option to bypass this step
   where the merchant can select the order was already paid ... we are now
   stuck at this step." Cause: `packages/core/src/protocol/orders/order-status.ts`
   ~771-800: an accepted order with no payment observed, no invoice sent and a
   replyable buyer offers only "Cancel order" (the invoice panel shows
   separately). Change: also offer "Confirm payment received" (action
   `confirm_payment`, status `paid`) there, through the same confirmation
   dialog the invoice-sent case uses (`templates/sell/src/routes/orders.tsx`
   ~1983, which asks the merchant to check their wallet first). Sending an
   invoice stays available. Check the seller orders screen shows both without
   crowding, and that confirming publishes stock exactly as the existing
   manual confirmation does. Test: the action list for that state includes
   confirm_payment; fail-before. Update any pinned case only if it asserts
   exactly this list, and say so.

## Report only (do not change)

- Refunds: cancelling a paid order returns nothing (the cancel dialog already
  says so). The owner wants this logged, not built. List what a refund would
  touch (the seller's wallet pay path, a status message to the buyer, where
  the buyer's Lightning address comes from) in five lines or fewer.

## Checks (in `/home/exedev/cc-ki22`)

```
REPO=/home/exedev/cc-ki22 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 300; api 608.

## Report

Per item: still true? cause (file:line), change (files, line counts), what the
user now sees, test + fail-before, pinned cases changed; root API (must be
unchanged); check tails; anything unsure.
