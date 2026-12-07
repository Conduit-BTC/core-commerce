# Known issues, batch 17: order recovery markers, cross-tab account lock, small storage leftovers

Work in `/home/exedev/cc-ki17` (git worktree, branch `known-issues-17`, cut from
`known-issues-16` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-16 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never contact public relays;
never spawn agents; never run `api:update` (list root names you add or remove
and why; I decide); never download packages or change dependencies; never
touch `.github/`. `docs/architecture/` is mine: read `known-issues.md`
("Status review (2026-11-26)" at the top, then the checkout screen, storage
step and automatic inbox sections) but do not edit it.

Keep every guard; change no rule about what counts as paid, accepted,
shipped or what stock does. A test per behaviour fix with fail-before
evidence (reverse, run, see it fail, restore); pure removals need no new test.
"Pinned" means a case in `tests/checkout-session.scenario.test.ts` or
`tests/buyer-order-tracking.scenario.test.ts` asserts today's behaviour:
change a pinned case only when the item is exactly that behaviour, and say
so. If an item needs a product decision, describe the options instead of
guessing. Stop at a clean point if an item is much bigger than expected. Each
item first: confirm it is still true at this head; if it is already fixed or
gone, say so and move on.

Background: batch 16 changed `resolveCheckoutOrderAttempt(orderId)` so the
recovery marker is cleared once the cart purchase is consumed, with the
session checked right before the consume (callers in `place-order.ts`,
`pay-now.ts`). Read that change first (`git show 10e3d706 -- packages/core/src/engine/shop/checkout-session/`).

## Items (in this order)

1. **Orders' `finishAcceptedOrderRecovery`** (`engine/shop/order-tracking/recovery-actions.ts`
   ~61-82) has the same consume-then-recheck flaw (pinned T4 in
   `tests/buyer-order-tracking.scenario.test.ts`: "a buyer session that ends
   right after the recovery is saved puts the recovery back…"). Apply the
   same fix as batch 16; update T4 (say so).
2. **Pay now's marker matches cart lines by content**: the marker stays
   after the consume until payment makes progress, and "Finish" matches cart
   lines by content, so it could consume an identical purchase the shopper
   added again. Bind the marker to the captured purchase's batch ids (the
   cart already identifies lines by batch identity since batch 4) so only
   that purchase is consumed. Keep old saved markers readable (fall back to
   today's match only for a marker without ids, or treat it as today; say
   which).
3. **The Network mutation lock (`withAccountMutationLock`,
   `account-network-mutation.ts` ~933) is per tab**, so Network settings in
   one tab and checkout or a product publish in another can each sign a
   list. Move it to a Web Lock per account the way batch 16 did for
   `ensurePrivateInbox` (`private-inbox-setup.ts`; same fallback when Web
   Locks are missing). Check no caller can deadlock by taking both locks in
   different orders; if one can, order them and say how.
4. **`recoverMerchantInventoryProduct` reads `input.db` twice**: read once.
5. **`dedupeUrls`** (`protocol/network/cached-relay-list.ts`) duplicates
   `uniqueRelayUrls` (`protocol/network/relay-url.ts`): merge if identical,
   else name the difference.
6. **Browser storage that pairs with database rows** (for example the cart
   cut-over marker in localStorage) was not checked against a new, empty
   database: list every localStorage/sessionStorage key that refers to
   database rows; for each, say what happens when the database is empty
   (new profile, cleared site data, the database deleted) and the key is
   not. Fix the ones that misbehave if the fix is small (clear or ignore the
   orphan key); report the rest.

## Report only (do not change)

- A pending (not yet delivered) inbox list created by checkout or a product
  publish can only be retried from Network settings. What would retrying it
  automatically (next checkout / next publish / app start) take, and is
  there a risk of signing twice?

## Checks (in `/home/exedev/cc-ki17`)

```
REPO=/home/exedev/cc-ki17 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 308; api 608 unless you list changes.

## Report

Per item: still true? cause (file:line), change (files, line counts), what
the user now sees (if anything), test + fail-before, pinned cases changed;
the report-only answer; root API changes; check tails; anything unsure; the
next 5 open entries you would fix after these.
