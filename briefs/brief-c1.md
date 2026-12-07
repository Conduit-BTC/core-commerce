# Config C1: issue #80 settings + the shipping-cost money-path fix

Work in `/home/exedev/cc-config-c1` (branch `config-c1`, from main at
55edf418 incl. #88; `bun install` done). Rules: never commit, push, stash,
reset or switch branches; never touch the index; no dev servers or relays
(ports 3000/3001/7777 free); no public relays; no agents; no GitHub posts;
no new dependencies; never install system packages; no `.github/`; don't
edit `docs/architecture/*`. Root API: prefer extending existing config
types (no new root names); if a new root name is truly needed, run
`bun run api:update` and list every added name in the report. For template
builds put this shim first on PATH (Node 18 on this VM is too old):
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/node-shim`.
Another agent works in parallel on C4 (UI brand: `packages/ui`, template
copy); PR #89 (`known-issues-34`) is open and touches
`checkout-session/place-order.ts`, `useSellerInboxLookup.ts`,
`order-schema.ts`, `merchant-payment-verification.ts` (a small try/catch),
`profile-repository.ts`, `scripts/templates/*`. Keep edits in those files
minimal and say which you touched.

Read first: the design
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/config-design.md`,
the audit's issue-#80 section
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/configuration-audit.md`,
`gh issue view 80`, and `packages/core/src/config.ts`
(`ConduitSettingsInput`, `defineConduitConfig`). Follow the existing
pattern: settings keys documented in their doc comment (default, unit,
range), validated in `defineConduitConfig` (throw one clear error naming the
key and the allowed range; no silent clamping), read by `engine/`/`react/`
from `config` inside functions, passed to `protocol/` as arguments
(protocol never imports config). Add each key to both templates'
`*.config.ts` (commented, default value) and `conduit/*` overlays where they
differ, and document it in the templates' AGENTS.md settings tables.
Every behaviour change has a test that fails before it.

## 1. Underpayment tolerance (money path)
`settings.checkout.underpaymentTolerancePercent` (seller app governs its
checks): default 10, range 0–10 (integer or one decimal). Replace the
fixed 10% in `protocol/orders/order-price-binding.ts` (pass it in) for
manual acceptance, the automatic paid check and the invoice suggestion
(audit lists the sites). 0 means the order must cover the current price
exactly. Tests: 0 refuses a 1-sat shortfall; 10 matches today; out-of-range
config throws.

## 2. Exchange-rate maximum age
`settings.pricing.rateMaxAgeMs`: default 300000, range 30000–3600000.
Used for checkout quote freshness (`CHECKOUT_QUOTE_MAX_AGE_MS`,
`isPricingRateQuoteFresh`), the seller's price binding, and display. The
rate refresh interval (today 4 min) must stay below the max age: derive it
(e.g. 80% of the max age, at least 15 s). Tests: a shorter age makes an
older quote stale; the refresh interval follows.

## 3. Low-stock buffer (owner decision)
- Shop: `settings.inventory.lowStockBuffer` (default 0 = off, integer
  0–`MAX_STOCK`). When a purchase would leave fewer units than the buffer
  (stock after purchase < buffer), checkout switches to "Send order"
  (order first) for that seller, reusing the existing switch in
  `engine/shop/checkout-authorization.ts` (~117-120, used when shipping
  can't be verified), with a short reason the buyer sees ("Few left: the
  seller confirms this order first."). Untracked stock never triggers it.
  If order first is not an enabled flow, keep pay now (say so in the doc
  comment).
- Seller app: `settings.inventory.lowStockWarning` (default 5, integer
  0–`MAX_STOCK`; 0 = no warning) replaces `LOW_STOCK_THRESHOLD` in
  `templates/sell/src/lib/productStock.ts`.
Tests for both.

## 4. Shipping cost is the buyer's own figure (critical money path)
`known-issues.md`: "Order shipping cost is the buyer's figure; 0 passes the
price checks" (detail under "From the seller orders screen": the order's
`shippingCostSats` is the buyer's own figure; a buyer can send 0 or none,
and both the acceptance total check and the invoice prefill accept it).
Fix on the seller side: for an order with lines that need shipping, the
shipping amount counted by acceptance, the automatic paid check and the
invoice suggestion must come from the seller's own signed shipping policy
(the order's shipping-policy quote, which the order schema already
re-derives from the signed policy since batch 34's split check / the quote
schema), never from a bare buyer figure. If such lines carry no valid
policy quote (coordinated shipping, or a hand-built order with 0), the
automatic paid check must NOT confirm it (leave it for the seller with a
clear reason, e.g. "Shipping isn't priced by your shipping policy: confirm
it yourself."), manual acceptance shows that reason, and the invoice
suggestion leaves shipping for the seller to fill. Digital-only orders and
orders whose lines ship free under the policy are unchanged. Trace the real
order-first and pay-now orders the checkout writes so none is refused
wrongly (the order run must still pass). Tests: a pay-now order with
physical lines, no quote and shipping 0 is not auto-confirmed (fail
before); a correctly quoted order still is; digital-only unchanged.

## Checks and report
`REPO=/home/exedev/cc-config-c1 ~/core-commerce-tools/gate.sh fast`,
`bun run typecheck:tests`, `PATH=<shim>:$PATH bun run template:check`,
`bun run conduit:check`, eslint/prettier on touched files. Report per item:
change, files, tests with fail-before, any API change; diff stat; check
tails; files shared with #89; one line per item for the docs.
