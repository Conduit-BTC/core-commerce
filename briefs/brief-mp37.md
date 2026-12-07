# Money-path batch 37: tests for the five untested areas

Work in `/home/exedev/cc-mp37` (branch `money-path-37`, from main at
dd795d6a; `bun install` done). Rules: never commit, push, stash, reset or
switch branches; never touch the index; no dev servers or relays (keep ports
3000/3001/7777 free); no public relays (tests use fakes or in-process
relays only); no agents; no GitHub posts; no `api:update` (608); no
dependency changes; no `.github/`; do NOT edit `docs/architecture/*`.
Details: `/home/exedev/cc-docs3/docs/architecture/money-path-findings.md`,
section "## Not covered by the tests" and the five "Untested:" checklist
rows.

This batch is **tests only**. Source changes are allowed only for a test
seam that cannot be avoided (keep it tiny, not in the root API) or for a
bug a test finds — and a found bug is reported first with the failing test,
then fixed minimally. Use the real code paths, not rebuilt copies: the point
of each item is that today's tests rebuild the shapes or replace the code
with fakes.

Three PRs not yet on main change nearby behaviour: #84 (`known-issues-32`:
no `pricingQuote` in pay-now order messages; D1 invoice rule; D4 `client`
tags ignored when re-sending a saved paid update), #85 (`money-path-35`:
payment record writes), #86 (`money-path-36`: order messages whose order
tag/buyer/merchant disagree with tags/author/recipient are refused; paid
never goes back). Don't write assertions that those PRs will break (e.g.
don't assert the presence of `pricingQuote`, or that a mismatched order
message parses). Before finishing, check your new tests also pass against
those branches: create a scratch detached worktree OUTSIDE cc-mp37 at
`origin/main`, merge `origin/known-issues-32 origin/money-path-35
origin/money-path-36` with `--no-verify` there (local only, never pushed),
copy your new/changed test files in, run them, report, then remove that
worktree (`git worktree remove --force`).

## The five areas

1. The seller's order message as the app builds it
   (`engine/merchant/merchant-order-publish.ts:105`, private today): test
   the real builder's output (kind, tags including `order`, `p`, status,
   `client` labels, content) for the main status updates (accepted,
   invoice/payment_request, paid, shipped, cancelled), through an exported
   seam only if needed.
2. The shipping-quote group wire form (`protocol/orders/order-message.ts:51`
   `serializeOrderRumorContent` and `:75`): an order carrying a shipping
   quote group round-trips (serialize → parse) with every field, and a
   tampered quote is rejected where the schema rejects it today.
3. The publishers and NIP-17 wrapping: `publishBuyerOrderMessage`
   (`engine/shop/order-publish.ts:376`) and `publishMerchantOrderMessage`
   (`engine/merchant/merchant-order-publish.ts:281`) with only the relay
   transport faked: the rumor is sealed and gift-wrapped (kind 13 / 1059),
   wrapped once for the recipient and once for the sender's own copy, the
   unwrapped rumor equals what was built, the relays chosen are the
   recipient's inbox relays, and a relay refusal surfaces as today.
4. The shipping-policy path of `buildCheckoutPricingIntent`
   (`protocol/checkout/checkout-payment.ts:173`): a cart with a
   shipping-policy quote produces the right total, a coordinated-shipping
   case is handled as today, and a stale/tampered policy quote is refused.
5. Payment automation across tabs (`react/useMerchantPaymentAutomation.tsx`):
   test the hook (or the engine function it drives) with two "tabs" sharing
   one database: only one confirms a given order paid, the other observes
   it, and an order is never confirmed twice. Use the existing hook test
   setups (`packages/core/tests/orders-hooks-wiring.test.ts`) as a model.

## Checks and report

`REPO=/home/exedev/cc-mp37 ~/core-commerce-tools/gate.sh fast`,
`bun run typecheck:tests`, eslint and prettier on touched files. Report per
area: tests added (file, names), what each pins, any source change and why,
any bug found (with the failing output); the result against the merged
#84+#85+#86 scratch tree; diff stat; check tails; one line per area for the
money-path update.
