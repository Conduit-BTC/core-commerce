# Known issues, batch 15: checkout identity and drafts, payment evidence, small leftovers

Work in `/home/exedev/cc-ki15` (git worktree, branch `known-issues-15`, cut from
`known-issues-14` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-14 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never spawn agents; never run
`api:update` (list root names you add or remove and why; I decide); never
download packages or change dependencies. `docs/architecture/` is mine: read
`known-issues.md` ("Status review (2026-11-26)" at the top, then the sections
"From the checkout screen", "From the settings and export steps" and "From
the payment evidence change") but do not edit it.

Keep every guard; change no rule about what counts as paid, accepted,
shipped or what stock does. A test per behaviour fix with fail-before
evidence (reverse, run, see it fail, restore); pure removals need no new test.
"Pinned" means a case in `tests/checkout-session.scenario.test.ts` asserts
today's behaviour: change a pinned case only when the item is exactly that
behaviour, and say so. If an item needs a product decision, describe the
options instead of guessing. Stop at a clean point if an item is much bigger
than expected. Each item first: confirm it is still true at this head; if it
is already fixed or gone, say so and move on.

## Items (in this order)

1. **Pay now sends as a guest when a signed-in account's signer is not
   ready** (`pay-now.ts` ~157-160, ~389-391; known-issues "payNow creates a
   guest identity whenever there is no ready signer"). A signed-in shopper
   whose signer is disconnected or still loading must never have an order
   sent under a throwaway guest key (they would lose the order from their
   account). Guest identity only when no account is signed in (and guest
   checkout is allowed by config, as today). Otherwise stop before anything
   is sent with a clear message (reconnect/unlock your signer) in the same
   style as the flow's other errors. Test with fail-before.
2. **Order first keeps the shipping draft** after an accepted-then-failed
   publish, and on a session change when the publish threw after acceptance
   (`place-order.ts` ~255-324). Clear it exactly as pay now does since
   batch 14 (once the order is on a relay, whatever the session). Update a
   pinned case only if it pins exactly this (say so).
3. **A recovery write for a receipt-only payment attempt sets the evidence
   to empty**, which would replace a payment-secret value recorded earlier
   for the same order (payment evidence section). Keep a recorded stronger
   evidence value; never downgrade it to empty. Test with fail-before. Do not
   change what counts as paid.
4. **The rule that a wallet confirmation must carry evidence
   `merchant_wallet` has no unit test of its own**: add one (no code change
   unless the test finds a bug; then report it).
5. **Small leftovers**:
   - `fetchDashboardStatsFromCacheOnly` throws if a cached row's content is
     the JSON text `null` (settings section; confirm it still exists; the
     status review lists it as gone).
   - `getOrderLifecycle` and `getOrderLifecycleRow` do the same thing; fold
     into one if identical (root API: report, do not remove root names).
   - A pure rule in `protocol/catalog` defaults the catalog source to
     "following" when none is passed while every caller passes one: make the
     parameter required.
   - `followListTestOverrides` in `follows.ts` is never set (no setter):
     remove it and its five fields.
   - `media-server-preferences.ts` ~725 `applyOwnerTransportAuthority` is a
     near-copy of `applyOwnerRelayTransportAuthority`
     (`engine/runtime/relay-settings.ts`, merged in batch 14); it differs only
     in skipping non-string and non-array input. Merge if the stricter input
     handling is safe for both callers; else say why not.

## Report only (do not change)

- `assertCheckoutItemsAvailable`'s `rateEvidenceRefresh` and
  `resolveCheckoutOrderAttempt`'s `isCurrent` are never passed (dead branch,
  `showReviewedRate` unused): describe what wiring them would change for the
  shopper vs removing them.
- Order first and pay now build the order message and saved record
  separately and they differ (order first drops `pricingQuote`; coordinated
  shipping is undefined in the message but 0 in the record): describe what a
  single builder would change in what the merchant receives.

## Checks (in `/home/exedev/cc-ki15`)

```
REPO=/home/exedev/cc-ki15 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 309; api 608 unless you list changes.

## Report

Per item: still true? cause (file:line), change (files, line counts), what
the user now sees (if anything), test + fail-before, pinned cases changed;
the two report-only answers; root API changes; check tails; anything unsure;
the next 5 open entries you would fix after these.
