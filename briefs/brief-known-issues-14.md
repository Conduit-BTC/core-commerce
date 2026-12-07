# Known issues, batch 14: checkout screen leftovers and small engine fixes

Work in `/home/exedev/cc-ki14` (git worktree, branch `known-issues-14`, cut from
`known-issues-13` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-13 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never spawn agents; never run
`api:update` (list root names you add or remove and why; I decide); never
download packages or change dependencies. `docs/architecture/` is mine: read
`known-issues.md` ("Status review (2026-11-26)" at the top, then the section
"From the checkout screen (2026-11-24)" and the bullets quoted below) but do
not edit it.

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

1. **Pay now leaves the buyer's address in session storage on a session
   change** (order first clears the saved delivery details before its
   session check, pay now after it; pinned T1). A different buyer session in
   the same tab must not inherit the previous buyer's address: clear it in
   pay now's session-change branch too, and update T1 (say so).
2. **A rejected navigation to Orders after a successful pay now consumes the
   same cart claim a second time** in the failure branch. Make the success
   path's consume happen once whatever the navigation does.
3. **`autoZapStartedRef` is never reset**, so a second `?intent=zap` on the
   same mounted checkout is ignored and stays in the URL. Reset it when the
   intent is consumed/finished so a new intent runs once, never twice for
   the same one.
4. **`pricingPreview` keeps the `Date.now()` of its memo**, so a quote turns
   stale only when items or the rate change, not with time. Make staleness
   follow time (a timer at the quote's expiry is enough; no polling loop).
5. **The saved-order recovery lookup runs again on every cart change**
   (`cart.mutationSequence` in its scope). Run it only when something it
   reads changes; keep its result correct after a purchase.
6. **Written twice**: dropping an armed zap out when the signer is lost (in
   `useCheckoutSession` and the zap out gate in `useCheckoutActions`, same
   message), and `checkoutEvidenceIsChecking` tested twice in order first.
   Keep one of each.
7. **Dead or stale bits**: `CheckoutMode`'s `"checkout"` member, the
   `guestZapMode` constant, orphan doc comments (one above
   `CHECKOUT_PRICE_REFRESH_RETRY_MS` in `useCheckoutOffer.ts` describes
   something else). Leave the `"shipping"`/`"payment"` steps as they are
   (report whether merging them is trivial).
8. **Engine small fixes** (each from known-issues ~575-600):
   - `preserveStrongestOwnFollowList` stamps `cachedAt` with `Date.now()`
     although a `now` parameter is in scope (`follows.ts` ~489).
   - `applyShopperRelayTransportAuthority` (`shopper-presets.ts` ~137) and
     `applyShopperTrustRelayAuthority` (`shopper-trust.ts` ~859): identical
     bodies? merge if so; the three owner-relay-authority readers: merge
     identical ones, name the differing ones for what they do.
   - `deriveOrderHeaderStatus` and `getMerchantConversationStatusDisplay`
     each end with two identical branches: fold them.
   - Three commerce test-override fields never read
     (`deleteCachedDirectMessages`, `persistProtectedInboxMessages`,
     `persistLegacyDirectMessages`, `commerce.ts` ~476): remove if unread.
   - `ConduitBrowserLocation` and `inferConduitAppOrigin` on the package root
     with no importer in templates, conduit, ui, scripts: report only (root
     API; I decide), do not remove.

## Checks (in `/home/exedev/cc-ki14`)

```
REPO=/home/exedev/cc-ki14 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 608 unless you list changes.

## Report

Per item: still true? cause (file:line), change (files, line counts), what
the user now sees (if anything), test + fail-before, pinned cases changed;
root API changes; check tails; anything unsure; the next 5 open entries you
would fix after these.
