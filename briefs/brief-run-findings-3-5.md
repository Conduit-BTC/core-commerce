# Paid-run findings 3 and 5, and a test type error

Work in `/home/exedev/cc-fixes` on the branch `run-findings` (checked out;
commits 46f8fb37 and 4c253da1 hold findings 1 and 2, already in PR #28; main
merged in). You never commit, push, stash, reset or switch branches; never
start dev servers or relays (tests and builds are fine); never spawn agents;
never run `api:update` (list root names you add or remove and why; I decide);
never download packages. `docs/architecture/` is mine: do not edit it. Do not
touch the files findings 1 and 2 changed unless you must, and say so if you do.

## Finding 3: the seller app's product share link

The seller app's Products page shows a **Share** button per product
(`apps/merchant/src/routes/products.tsx`, `getShareableProductUrl` ~line 236,
rendered ~line 3160) whose link comes from `getProductUrl`
(`packages/core/src/engine/catalog/market-links.ts`) → `inferConduitAppOrigin`
(`packages/core/src/engine/catalog/app-links.ts`): the current origin if it is
the shop, else a preview host pair, else a local port pair
(`LOCAL_PORT_PAIRS` in `protocol/kernel/app-links.ts`: 3000/3001,
5173/5174, 7000/7001), else the store setting `app.shopUrl`; when that is
null, `buildMarketProductShareUrl` throws and the button is not rendered.

What went wrong in the paid run:
- (a) **Seller template, `app.shopUrl` unset** (the template default, by the
  owner's ruling): no Share button at all and no hint why. A template seller
  cannot share products until they find the setting.
- (b) **Conduit's seller app in mock mode on a port that is not paired** (my
  test ran it on 5301 with the shop on 5302): the link pointed at the live shop
  `https://shop.conduit.market`, which cannot see a local relay's products.

Fix:
1. When no shop origin can be found, the Products page shows a short,
   unobtrusive hint where the Share buttons would be (once per page, not per
   card), naming the setting: e.g. "Set the shop address (`app.shopUrl` in the
   store settings) to get share links for your products." Keep the wording
   generic (no "Conduit"; the seller template's brand scan must still pass;
   use `config.app.name` if a name is needed).
2. In mock mode (find how core knows it: relay isolation / the E2E or mock
   relay setting; use the existing flag, do not invent a new env var), never
   fall back to the configured production `app.shopUrl`: use the current
   origin, a preview pair or a local port pair; otherwise no link (and the
   hint from 1, with mock-mode wording saying to run the shop on its paired
   local port, e.g. shop 3000 and seller app 3001). Check the same fallback in
   `getIdentityUrl` and the merchant-side links (`merchant-links.ts`) and
   apply the same rule where a production origin would be wrong in mock
   mode; say what you changed and what you left.
3. Seller template `AGENTS.md` and `sell.config.ts` comment for `shopUrl`:
   say that without it the Share buttons are hidden and the hint shows; that
   locally the paired ports (shop 3000, seller app 3001; see the shop's
   `bun run dev`) give working links without it. Shop template `AGENTS.md`
   pairing section: the same port pairing, one line.
4. Tests: unit/scenario tests for the origin choice (mock mode never yields
   the production origin; no origin → null and the hint condition) in the
   repo's existing style for app links (search `tests/` for app-links or
   inferConduitAppOrigin). Fail-before for the mock-mode rule.

## Finding 5: document confirming a pay-now order by hand on a local relay

On a local relay, a "Hold to zap out" (pay-now, zap) order cannot be
confirmed automatically by the seller: the zap receipt is published by the
payer's Lightning provider to the relays named in the zap request, and a
provider cannot reach a local relay. Merchant invoices are confirmed
automatically by the seller's wallet connection. In both templates'
`AGENTS.md`, in the local-testing section (find the existing mock/local relay
part): one short paragraph saying this, and that the seller confirms such an
order by hand after checking the wallet received the amount (the Confirm
payment action), and that on public relays the receipt arrives normally.
Check the claim against the code first (how a pay-now order becomes paid on
the merchant side: zap receipt kind 9735, buyer receipt, wallet lookup of a
zap invoice) and adjust the wording to what the code actually does; say what
you found.

## Test type error

`bunx tsc --noEmit -p tsconfig.json` (repo root) reports
`tests/wallet-migration.test.ts(335,51): error TS2339: Property 'wallet' does
not exist on type 'LegacyNwcMigrationResult'`. Fix the test (narrow on the
result's status; do not change the type unless it is wrong; say which).
Then report: is the root `tsconfig.json` checked by any gate or CI step today?
How many errors does it report after your fix? If zero, say what command CI
would run to keep it at zero (do not edit CI; I decide).

## Checks (in `/home/exedev/cc-fixes`)

```
REPO=/home/exedev/cc-fixes /home/exedev/core-commerce-tools/gate.sh fast
bun run template:check
bunx tsc --noEmit -p tsconfig.json
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 608 unless you list changes.

## Report

Per item: cause (file:line), what changed (files, line counts), the exact
hint and docs wording, tests and fail-before evidence, root API changes if
any; the tsconfig answer; gate, template:check and tsc tails; anything unsure.
