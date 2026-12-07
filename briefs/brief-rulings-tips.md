# Owner rulings 2026-11-24: tip recipient setting, empty curated list, pairing docs, late unclear report

Work in `/home/exedev/github/conduit/core-commerce-analysis/core-commerce`
on the branch `sell-template` (checked out, clean at `8c39aa90`, open as PR
#21). You never commit, push, stash, reset or switch branches; never start
dev servers or relays; never spawn agents; never run `api:update` (if the
root API must change, list each added/removed name and why; I decide);
never download packages. `docs/architecture/` is mine: do not edit it.
Money path (tips, payment reports): be exact, show fail-before evidence.

## 1. Tips pay the store's own recipient (ruling: "add a tip-address setting, still off by default")

Today `packages/core/src/protocol/checkout/project-tip-authorization.ts`
hard-codes Conduit's recipient (`PROJECT_TIP_RECIPIENT_PUBKEY`,
`PROJECT_TIP_LIGHTNING_ADDRESS = receiver@conduit.cash`,
`PROJECT_TIP_PAY_REQUEST_URL`, `PROJECT_TIP_MESSAGE`), used by
`engine/shop/project-tip.ts`, `engine/shop/guest-project-tip.ts`,
`react/useProjectTipReceipt.ts`, `packages/ui/src/components/ProjectTip.tsx`.
These constants are on the package root (`index.ts`).

- Make the recipient a store setting in the `tips` block of
  `packages/core/src/config.ts` (next to `tips.enabled`): the Lightning
  address, the recipient's Nostr pubkey if receipt verification needs it
  (find out what the pubkey is used for and say), and the tip message.
  Derive the pay-request URL from the address (standard LUD-16 mapping)
  unless something needs it separate. Pick clear names.
- Core default: no recipient, and `tips.enabled` defaults to **false**.
  Enabling tips without a valid recipient must fail at start-up with a
  message naming the setting (same style as the other config errors).
- Both apps write Conduit's values out in full (`apps/market/shop.config.ts`,
  `apps/merchant/sell.config.ts` if tips apply there) with `enabled: true`
  where they have it today, so the apps behave exactly as now: same
  address, pay request, pubkey, message, amounts. Test it (extend
  `tests/store-identity.test.ts`).
- Visible tip text uses the store name or the configured message, not
  "Conduit". Amount rules (`PROJECT_TIP_MIN_SATS`, amounts) stay.
- Templates: tips off, recipient empty, with a comment saying how to turn
  them on; `AGENTS.md` settings tables updated. Remove the tip entries from
  `BRAND_ALLOWED` in `scripts/templates/template_project.ts` (they must no
  longer be needed: the scan must still pass with them gone).
- Root API: prefer keeping exported names (as values read from config, or
  functions) if that is simple; otherwise list what changes.

## 2. Templates ship an empty curated seller list (ruling: yes)

The shop template still carries Conduit's curated sellers
(`src/data/market-merchants.json`, from `apps/market/src/data`). In the
template it must be empty (`[]`) through the template overlay (the app
keeps its list). Check the products page with an empty curated list and
the template's `catalog.defaultSource`: a new shop must not show a broken
or misleading page. If `"combined"`/`"curated"` with an empty list gives an
empty or confusing state, pick the template default that works
(`"following"` or `"combined"`) and say why. `AGENTS.md`: how to fill the
list. Check whether the seller template carries any curated list too.

## 3. Pairing docs (ruling: `sellerAppUrl` empty by default, explained in both AGENTS.md)

The seller template's `AGENTS.md` has "Pairing with a shop". Give the shop
template's `AGENTS.md` the matching "Pairing with a seller app" section:
the shared `app` block (name, client tag), the shop's `sellerAppUrl` ↔ the
seller's `shopUrl`, the same relay, what happens without it (order notices
arrive as ordinary messages; orders still work). Also add to **both**
`AGENTS.md` files a short "Protocol names are not branding" note: tag
names and d-tags such as `conduit_shipping_table`,
`conduit-shipping-policy`, the `conduit` order extension tag and
`conduit-order-notification` are the shared data format every shop and
seller app read and write; they are fixed by core; do not rename or
configure them (doing so breaks orders and shipping with every other app
and with data already on relays).

## 4. Late payment report from "unclear" (ruling: accept it like the ordinary report)

Commit `87fd0847` lets the buyer report a QR payment from the unclear state
(`paymentStatus === "ambiguous"`) only while that attempt's invoice is
unexpired (`hasUnexpiredUnclearInvoice` in
`protocol/checkout/order-payment-rules.ts`, used by
`canSubmitExternalPaymentReport`, `canClaimManualInvoiceReport` in
`order-view.ts`, and `existingManualInvoiceIsAdmissible` in the
`claimExternalOrderPaymentProof` transaction in
`platform-web/storage-dexie/order-lifecycle.ts`). The ordinary manual
report is accepted after expiry. Make the unclear-state report follow the
same expiry rule as the ordinary manual report (read what that rule is and
apply exactly that), keeping every other guard (that attempt's own
invoice, amount, payment hash, one proof per claim, no second proof). The
QR/invoice itself is still not offered once expired (paying an expired
invoice is impossible); only the "I paid" report stays available. Check
what the buyer screen shows after expiry in the unclear state so the
report action is reachable (`apps/market/src/routes/orders.tsx`,
`ExternalWalletPanel.tsx`, `showUnclearInvoice` in
`protocol/orders/buyer-order-actions.ts`). Tests in
`tests/buyer-order-tracking.scenario.test.ts`: report after expiry
accepted, one proof; twice → one proof; the earlier T11 cases still hold
(adjust the "expired → refused" one, say exactly how). Fail-before:
reverse, run, restore.

## Checks (repo root)

```
/home/exedev/core-commerce-tools/gate.sh fast
bun run template:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 605 unless you list changes.

## Report

Per item: what changed (files, line counts), settings added with defaults,
the apps' explicit values, tests and fail-before evidence, root API changes
if any, gate and template:check tails, anything unsure.
