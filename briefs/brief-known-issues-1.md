# Known issues, batch 1: order screens that tell the user the wrong thing

Work in `/home/exedev/cc-ki` (git worktree, branch `known-issues-1`, cut from
`test-typecheck` at `d6c2ccbf`: the templates are the source of the screens
(`templates/shop` = the shop/buyer app, `templates/sell` = the seller app),
`conduit/` is Conduit's overlay, `apps/` is gone; `bun install` done). You
never commit, push, stash, reset or switch branches; never start dev servers
or relays (tests and builds are fine); never spawn agents; never run
`api:update` (list root names you add or remove and why; I decide); never
download packages or change dependencies. `docs/architecture/` is mine: read
`docs/architecture/known-issues.md` for context but do not edit it. This is
the order and payment display path: keep every guard, change no rule about
what counts as paid, accepted, shipped or what stock does; show fail-before
evidence for each fix (reverse it, run its test, see it fail, restore).

## Fix each of these (one at a time; a scenario/unit test each)

1. **"Waiting for merchant" after the merchant confirmed.** The buyer's order
   header (core `protocol/orders/order-view.ts` and the shop's
   `src/routes/orders.tsx` / `src/lib/order-view.ts`) still says
   "Merchant confirmation / Waiting for merchant" with a spinner on an order
   the merchant has confirmed or marked paid (seen in the 2026-11-25 paid
   run). It must show the real state.
2. **"Retry acceptance publication" always shown** on an accepted order in
   the seller app (`templates/sell`, order detail). Show it only when the
   acceptance message actually failed to publish (find the delivery state
   that says so).
3. **A receipt marked "retry needed" still asks the buyer to resend** after
   the merchant has confirmed the payment. Once the merchant confirmed, the
   resend prompt is not needed: show the receipt row as not needed (consistent
   with the "No receipt needed" wording already in the shop's
   `src/lib/order-view.ts`, `isPaidOnMerchantConfirmationOnly`), never claim
   it was delivered.
4. **Pay-now says "Merchant returned a Lightning invoice"** when the
   invoice came from the merchant's Lightning address provider at checkout,
   not from the merchant. Use wording that is true for each source.
5. **"Some recent order updates may be missing" and "Finish order recovery"
   flash** on the order page right after a successful payment or order.
   Find what state shows them during the hand-off and stop showing them for
   that transient state without hiding a real recovery need.
6. **"Loading profile" forever** in the seller app's header when the seller
   has no profile yet. After the profile read settles with nothing, show the
   short npub (or "No profile yet") instead of a loader.
7. **The empty "Open orders" card** on the seller dashboard: check what it
   shows with no orders and make the empty state say so plainly.
8. **Dead profile link in the seller app:** with no shop address known,
   `getIdentityUrl` (core `engine/catalog/market-links.ts`) returns a relative
   `/npub…` path the seller app has no route for. Where the seller app renders
   it, do not render a link when there is no shop origin (show the plain short
   npub).
9. **Signer slower than 60 s gets the relay message.** The checkout relay
   time limit (`engine/shop/checkout-session/relay-time-limit.ts`, used in
   `place-order.ts` / `pay-now.ts`) also covers the signer's approval of the
   order. Either keep the signer's approval out of the limit (only if it is
   cleanly separable from the publish without weakening the no-duplicate
   guarantee documented there; read it), or keep the limit and make the
   message true for both causes, e.g. "Your signer or the relay didn't answer
   in time; the order was not sent. Try again." Pick, say why, and keep the
   existing T9 tests in `tests/checkout-session.scenario.test.ts` passing.

If one of these turns out to be already fixed, or not reproducible from the
code, say so with evidence and move on. If one needs a product decision you
cannot make from the code, do not guess: describe the options.

## Checks (in `/home/exedev/cc-ki`)

```
REPO=/home/exedev/cc-ki /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 608 unless you list changes.

## Report

Per item: cause (file:line), what changed (files, line counts), the exact
wording the user now sees, test and fail-before evidence, or why it was
skipped; root API changes if any; check tails; anything unsure.
