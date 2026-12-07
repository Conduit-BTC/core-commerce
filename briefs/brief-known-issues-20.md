# Known issues, batch 20: pending relay list, invoice query key, scope leftovers, file sizes

Work in `/home/exedev/cc-ki20` (git worktree, branch `known-issues-20`, cut from
`known-issues-19` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-19 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never contact public relays;
never spawn agents; never run `api:update` (the root API must stay at 608;
if a change seems to need a root name, find another way or stop and report);
never download packages or change dependencies; never touch `.github/`.
`docs/architecture/` is mine: read `known-issues.md` ("Status review
(2026-11-26)" at the top, then the seller orders screen and root splits
sections) but do not edit it.

Keep every guard; change no rule about what counts as paid, accepted,
shipped or what stock does. A test per behaviour fix with fail-before
evidence (reverse, run, see it fail, restore); pure refactors need the
existing tests to pass. "Pinned" means a case in a `*.scenario.test.ts`
asserts today's behaviour: change a pinned case only when the item is exactly
that behaviour, and say so. If an item needs a product decision, describe the
options instead of guessing. Stop at a clean point if an item is much bigger
than expected. Each item first: confirm it is still true at this head.

Background: batch 18 made the private inbox setup send a staged but
undelivered inbox list (kind 10050) again, exact bytes, never a new
signature, bounded by 9 s (`private-inbox-setup.ts` step 0;
`retryAccountNetworkMutationHoldingLock` in `account-network-mutation.ts`).
Read `git show 004b822f -- packages/core/src/engine/account/` first.

## Items (in this order)

1. **A pending relay list (kind 10002) is retried only from Network
   settings.** Find who stages a 10002 list besides Network settings, and
   where a later action could send the pending one again the same way
   (exact bytes, never a new signature, under the account lock, bounded so
   no user action waits longer than today). If there is a natural place
   (the same step 0 covers the whole pending distribution, for example),
   do it with a test (relays down then up: one signature, the same bytes
   delivered later). If there is none without a new trigger, describe the
   options and stop for this item.
2. **The saved-invoice query key holds a token per conversation object**
   (`useMerchantOrder.ts` `getPendingInvoiceQueryToken`; seller orders
   screen section), so every inbox refresh re-reads the invoice status. Key
   it on what the read depends on (the order and the invoice messages'
   ids). Test: an inbox refresh with no new invoice message does not re-read;
   a new invoice message does. Fail-before.
3. **`MerchantOrderScope.isCurrentSelectedOrder` is never read by the
   engine**: remove it from the scope (and its callers' plumbing).
4. **Type-only imports leaving `protocol/`** (`product-delivery-notice.ts`
   x2, `account-network-evidence.ts`; boundaries report): move the types
   they need into `protocol/` (or the imported type's own home under
   protocol), so `protocol/` imports nothing from engine/platform-web.
   Boundaries must go down.
5. **Files over the 500-line limit**: `useBuyerOrderDetail.ts` (507): move
   the hand-off subscription into its own hook. Then, if each is a clean
   cut, `useCheckoutOffer.ts` (521) and `useMerchantOrder.ts` (558): one
   cohesive piece out of each. Pure refactors; existing tests
   (`orders-hooks-wiring.test.ts` included) must pass unchanged. Leave
   `pay-now.ts` (672) and report what a split would look like.

## Checks (in `/home/exedev/cc-ki20`)

```
REPO=/home/exedev/cc-ki20 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green (it now includes `tsc-workbench`); boundaries below 305; api 608.

## Report

Per item: still true? cause (file:line), change (files, line counts), what
the user now sees (if anything), test + fail-before, pinned cases changed;
root API (must be unchanged); check tails; anything unsure; the next 5 open
entries you would fix after these.
