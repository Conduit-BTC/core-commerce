# Money-path findings

Behaviour pinned by the characterisation tests on 2026-11-22 that looks risky
or wrong. The tests describe what the code does today; they do not approve it.
Only the two items under "Most serious" have been changed. Each item needs a decision: fix before the
restructure touches that code, fix as part of it, or accept.

None of these were introduced by removing Spark or event markets; they are in
code inherited from conduit-mono.

Paths are under `packages/core/src/legacy/` unless given in full. Line numbers
marked ~ are approximate and were measured at `32723376`.

## Most serious — both fixed

Fixed on `restructure` and `delete-forward` the same day. The tests that pinned
the old behaviour now assert the new one.

### Possible double payment

`apps/market/src/lib/order-payment-service.ts` ~2105-2113. If the wallet throws
after the invoice has been handed to it, the attempt is recorded as `failed`
unless the error message contains `AMBIGUOUS_PAYMENT_WARNING`
(`payment-rails.ts` 28-31). A failed attempt can be retried, and the retry can
pay a second invoice while the first payment actually went through.

Fix: any error thrown while the invoice is with the payment rail, before the
rail returns a classified result, is recorded as `ambiguous`. That status
blocks another automatic payment until the buyer has checked their wallet.

### Deleted-product check never fires for stored deletions

`merchant-order-acceptance.ts` ~53-57 requires `isVerifiedNostrEvent(deletion)`.
That check is by object identity (a WeakSet in `verified-public-event.ts`
~137). Deletion records read back from `db.productTombstones` (~213) are fresh
copies, so they never match, and "Known deletion evidence blocks this product."
(~226) cannot be reached in practice. A merchant can accept an order for a
product they have deleted.

Fix: the stored deletion is checked by its signature
(`isValidSignedPublicNostrEvent`), as the product write path already does.

## Buyer payment record (`order-lifecycle.ts`)

- `createOrderLifecycle` (130-142) replaces the whole record, including paid
  state and proof, and resets `createdAt`.
- `patchOrderLifecycle` (2033-2044) has no guard and no transaction. It can set
  paid, turn paid into failed (payable again), and lose concurrent updates.
- `patchClaimedOrderLifecyclePayment` (1061) lets the claim owner mark an order
  paid with no invoice or preimage.
- `recordOrderPaymentWalletSuccessRecovery` (1570) has no claim or state
  guard. It marks cancelled or unclaimed orders paid with any strings.
- The conclusive-proof checks (1636-1665) accept any non-empty preimage,
  without checking it against the payment hash.
- `claimExternalOrderPaymentProof` (1407) marks paid on the buyer's word,
  accepts any stored string as the invoice, and works on cancelled orders. Only
  `completed` is excluded (1514).
- `claimOrderPaymentProofDelivery` (1303) does not check that the order is
  paid.
- `recordObservedOrderPaymentReceipt` (1168) marks paid on a matching
  `zapRequestId` alone.
- `reconcileInterruptedOrderPayment` (1678): a missing lease timestamp counts
  as expired (1697-1702). The `not_interrupted` result (1823) leaves a stale
  `paymentClaimId`, so the order can never be claimed again.
- `paymentTargetsEqual` (460-470): a record without `paymentTarget` always
  returns `snapshot_mismatch`.
- `replaceOrderPaymentTarget` (890) is allowed while another tab holds the
  claim, if the status reads failed.
- Legacy reconcile (1906): paid + pending + invoice stays paid without proof
  (1975-1996); paid + pending without invoice goes back to failed and payable
  (1998-2011); restoring an attempt drops `zapReceiptId`.
- `deriveOrderLifecyclePhase`: a failed payment on a delivered order reads
  `in_progress`.

## Merchant acceptance and inventory

- Acceptance does not compare the order's price with the listing's
  (`merchant-order-acceptance.ts` ~244).
- A first-use inventory row is created even when acceptance then fails for
  insufficient stock.
- Untracked stock accepts any quantity and still bumps the revision.
- `resumeMerchantInventoryPublication` swallows signing failures
  (`merchant-inventory.ts` ~520) and publish errors (~545).
- `readMerchantAcceptedOrder` reports another merchant's acceptance with the
  same order id as a conflict error.

## What counts as paid

- `order-status.ts` `isMerchantOrderPaid` (339-345) treats a shipping update,
  or status shipped / complete / delivered, as paid.
- `order-summary.ts` ~208-213: `paymentConfirmed` and `accepted` use `.some`
  over every status ever seen, so they stay true after cancellation. Merchant
  "paid" needs no evidence from the buyer.
- The summary does not set `paymentConfirmed` from a shipping update, but the
  buyer's view does (`apps/market/src/lib/order-view.ts` ~584-585). The two
  disagree.
- Without explicit participants, buyer and merchant roles come from the first
  order message in the array (`order-summary.ts` 133-137).
- `getEffectiveMerchantOrderStatus` (217) returns null, not "pending", when
  there are no status updates. A later "accepted" replaces "paid".
- `hasPaymentProofEvidence` (`orders.ts` ~296-310) checks only that proof
  fields are present.
- The message parser does not compare the order id in the tag with the one in
  the payload, the payload's buyer and merchant with the message's author and
  recipient, or the amount tag with the invoice.
- With no local record, the buyer's view shows paid from the buyer's own proof
  message.
- `apps/merchant/src/lib/order-phase.ts` 231: `canMerchantIssueOrderInvoice`
  ignores `invoiceSent`, and `getMerchantOrderActions` offers "confirm payment"
  with no buyer evidence once an invoice is sent.

## Other

- `apps/market/src/lib/order-payment-service.ts`: failures of
  `savePaymentAttempt` (~1925), proof publishing (~1991) and
  `updatePaymentAttempt` are swallowed.
- `apps/merchant/src/lib/merchant-invoice.ts`: the amount comes only from the
  caller; the module never sees the order total. Mock-payments mode ignores the
  selected source and skips validation. `delivery_unknown` has no exit until
  the invoice expires.
- `protocol/shipping` allocation: `amountSats` wins over `amountMinor` and
  currency with no comparison between them.

## Not covered by the tests

- The order message as the apps actually build it. The buyer's is assembled
  inline in `apps/market/src/routes/checkout.tsx` ~2288-2314 and the merchant's
  in a private function in `merchant-order-publish.ts` ~133-160. The tests
  rebuild both shapes instead of calling that code.
- The shipping-quote group wire form.
- Publishing: `publishBuyerOrderMessage`, `publishMerchantOrderMessage`,
  paid-confirmation replay, NIP-17 wrapping, relay delivery.
- `observeOrderPublicZapReceipt`, payment with an updated address or renewed
  invoice, `resendOrderProof`, `prepareMerchantInvoicePaymentAction`.
- `submitExternalPaymentProof` beyond its no-signer failure path.
- Fiat conversion and shipping-policy paths of `buildCheckoutPricingIntent`.
- Merchant payment automation, React and route code, behaviour across tabs.
