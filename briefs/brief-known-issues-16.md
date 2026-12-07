# Known issues, batch 16: checkout marker order, dead rate branch, inbox list, build hygiene

Work in `/home/exedev/cc-ki16` (git worktree, branch `known-issues-16`, cut from
`known-issues-15` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-15 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never spawn agents; never run
`api:update` (list root names you add or remove and why; I decide); never
download packages or change dependencies; never touch `.github/`.
`docs/architecture/` is mine: read `known-issues.md` ("Status review
(2026-11-26)" at the top, then "From the checkout screen", "From the
automatic inbox work", "From the root splits", "From the settings and export
steps") but do not edit it.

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

1. **Order first consumes the cart before it clears the recovery marker**
   (pinned T7): if the buyer session changes between the two checks in
   `resolveCheckoutOrderAttempt`, the marker is put back and the attempt
   kept although the cart is already consumed. Make the marker and the cart
   agree (the marker must never point at a purchase that is no longer in the
   cart, and an order on a relay must never be sendable twice). Update T7
   (say so).
2. **Dead rate-evidence branch**: remove `assertCheckoutItemsAvailable`'s
   `rateEvidenceRefresh` parameter and branch (`authorization.ts`),
   `allowPricingRateEvidenceRefresh` / `reviewedRateInput` /
   `hasSameReviewedPricingTerms` (`checkout-authorization.ts`, if no other
   caller or test), `showReviewedRate` (`scope.ts`, `useCheckoutActions.ts`
   ~301, the test helper), and `resolveCheckoutOrderAttempt`'s `isCurrent`
   (only pinned T7 passes it; have the test drive that check through the
   scope instead). Nothing changes for the shopper.
3. **Two stale comments** say Network settings is the only place that
   publishes the inbox list (`templates/shop/src/routes/messages.tsx` ~362,
   `templates/sell/src/routes/messages.tsx` ~145): correct them.
4. **Two tabs checking out at once can each sign an inbox list** (automatic
   inbox work): find where checkout signs the inbox list; if a cross-tab
   lock already exists for similar work in this codebase (look for
   `navigator.locks` or the existing lease/claim helpers), use it so only one
   tab signs and the other reuses the result. If there is no small way,
   describe the options and stop for this item.
5. **When `packages/core/dist` is missing, an app build falls back to core's
   source without saying so** (settings and export steps): make the fallback
   print one clear line at build time (or fail, if the templates' standalone
   builds require dist; read `vite.config` of both templates and the
   standalone ones first and say which you chose and why).
6. **`bun run smoke:nip42` fails** (root splits; failed before the
   restructure): find why. If it needs a live public relay, do not run it
   against one: report what it does and recommend fixing it to use the local
   relay script (`scripts/dev/relay_bun.ts`) or removing it. Fix only if the
   fix is local and small.

## Report only (do not change)

- `checkout.guest.enabled` does not affect tips from signed-out visitors:
  what a tip from a signed-out visitor does today, and the options.
- With `checkout.flows` set to pay now only, text still mentions zap out,
  and the "send the order first" sentences are removed by matching their
  exact wording: list each place, and sketch a structured replacement.

## Checks (in `/home/exedev/cc-ki16`)

```
REPO=/home/exedev/cc-ki16 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 309; api 608 unless you list changes.

## Report

Per item: still true? cause (file:line), change (files, line counts), what
the user now sees (if anything), test + fail-before, pinned cases changed;
the report-only answers; root API changes; check tails; anything unsure; the
next 5 open entries you would fix after these.
