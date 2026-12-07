# Known issues, batch 3: the "next to fix" list

Work in `/home/exedev/cc-ki3` (git worktree, branch `known-issues-3`, cut from
`known-issues-2` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1 and 2 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never spawn agents; never run
`api:update` (list root names you add or remove and why; I decide); never
download packages or change dependencies. `docs/architecture/` is mine: read
`known-issues.md` ("Status review (2026-11-26)" at the top lists these) but do
not edit it.

## Fix these (one at a time; a test each, fail-before evidence: reverse, run,
see it fail, restore)

Money and order correctness first:

1. `verifyMerchantPaymentCandidates`
   (`packages/core/src/engine/merchant/merchant-payment-verification.ts:~109`):
   one failed confirmation publish stops the rest of that pass. Make each
   candidate independent (a failure for one order must not skip the others),
   keep the failed one retryable exactly as today, and never mark anything
   paid that the current rules would not.
2. `findCandidate` (`protocol/orders/merchant-payment-verification.ts:~70-76`)
   does not check the buyer order message's order id against the order being
   verified. Add the check so a proof or invoice from another order can never
   confirm this one.
3. `hasAcceptedInvoiceInEncryptedHistory` (`merchant-invoice.ts:~652`)
   compares invoices exactly; the other invoice comparisons trim and
   lowercase (BOLT11 is case-insensitive). Make it consistent.
4. One malformed cart line hides the whole cart
   (`shopping-cart-repository.ts:~249-256`): skip only the bad line (and keep
   it out of checkout), so the rest of the cart shows; do not silently delete
   stored data the user may recover.
5. Checkout-link spec tags always read "changed" at checkout
   (`cart-model.ts`: the import keeps the specs, the rebuild at ~675-680 drops
   them, the fingerprint at ~604 includes them). Make the import and the
   rebuild agree so an unchanged listing reads unchanged, without weakening
   the change detection for a listing that really changed.

Then smaller user-facing ones:

6. The seller app's NWC relay error (`packages/core/src/wallets/nwc/nwc.ts`)
   still appends the raw relay error to "Failed to connect to NWC relay(s).";
   give it the same clear wording batch 2 gave the shop
   (`buyer-nwc-session.ts`: "Couldn't reach this wallet's relay. Trying
   again." or a seller-appropriate equivalent). Test without a slow timeout
   (inject the connect failure).
7. The product form says an image URL must be https only once one is typed
   (`product-form.ts:~422-424`): show the requirement up front as the field's
   help text (no error before the user types).
8. The dev server binds to the LAN by default
   (`templates/shop/vite.config.ts:~47`, and the same in `templates/sell`;
   `conduit/*/vite.config.ts` carries copies: keep `bun run conduit:check`
   passing, so update the overlay copies too only if they are overlay files):
   bind to localhost by default, keep an opt-in (e.g. `--host` or an env
   var) and say it in both templates' README/AGENTS.md where the dev server
   is described. Check the standalone `vite.config.ts` in
   `templates/*/standalone/` too.

If an item turns out fixed or not reproducible, say so with evidence. If one
needs a product decision, describe the options instead of guessing.

## Checks (in `/home/exedev/cc-ki3`)

```
REPO=/home/exedev/cc-ki3 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 608 unless you list changes.

## Report

Per item: cause (file:line), change (files, line counts), what the user now
sees (if anything), test + fail-before; root API changes; check tails;
anything unsure; the next 5 open entries you would fix after these.
