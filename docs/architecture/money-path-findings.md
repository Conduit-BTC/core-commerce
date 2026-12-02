# Money-path findings

Behaviour pinned by the characterisation tests on 2026-11-22 that looks risky
or wrong. The tests describe what the code does today; they do not approve it.
The checklist below holds today's status. Each open item still needs a call:
fix it, or accept it.

None of these were introduced by removing Spark or event markets; they are in
code inherited from conduit-mono.

The paths in the sections below are the original ones unless a "now" note
gives the current place: under `packages/core/src/legacy/` unless given in
full, with line numbers marked ~ approximate, measured at `32723376`. Current
paths, in the checklist and the "now" notes, are under `packages/core/src/`
unless given in full.

## Checklist (2026-12-03)

8 open · 0 decisions · 47 fixed, gone or accepted

⬜ is still open or waiting for the owner, ✅ is fixed, gone or accepted;
checked against `main` at `4da9ec1b` (after #68, merge commit `591c43ba`) on
2026-12-01. Updated on 2026-12-02 at `dd795d6a` (after batches 27-31, #74,
#75 and #82) for the owner's decisions of that day (`decisions-log.md`), with
the line numbers moved to that commit. Updated on 2026-12-03 for batch 32
(#84), money-path batches 35-37 (#85-#87) and C1 (#92): 32 rows closed (3
by batch 32, 29 of the 30 checklist items by batches 35-37; the payment
automation hook's render and routes are still untested), 7 follow-ups added.
The rows they closed keep their `dd795d6a` paths; the new rows' line numbers
are at `640a7e17`. Owner's release scope (2026-12-02): the open rows wait
until after the first npm release (0.1.0). The sections below are the
history, with the details.

### Open

|     | Item                                                                                             | Where (now)                                                                                 | Section / batch                                          |
| --- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| ⬜  | Untested: payment automation hook render and routes (across tabs tested since batch 37)          | `react/useMerchantPaymentAutomation.tsx`                                                    | Not covered by the tests (in part since); batch 37 (#87) |
| ⬜  | Refusals before a retry claim are kept in runtime state, not shown on Orders                     | `engine/shop/order-tracking/payment-actions.ts:179`                                         | Batch 32 (#84)                                           |
| ⬜  | Proof-claim leases still treat a missing lease as expired                                        | `platform-web/storage-dexie/order-lifecycle.ts:832` (and `:964`, `:1310`, `:1596`, `:1601`) | Buyer payment record; batch 35 (#85)                     |
| ⬜  | Next-lease timer doesn't know the last-write fallback (re-checked on the next refresh)           | `protocol/checkout/order-payment-recovery.ts:3`                                             | Buyer payment record; batch 35 (#85)                     |
| ⬜  | A refused external payment report gives the buyer no message                                     | `engine/shop/order-payment-service.ts:2435`                                                 | Buyer payment record; batch 35 (#85)                     |
| ⬜  | No local record with a proof: "Payment sent" waiting while "Receipt sent" is complete (cosmetic) | `templates/shop/src/lib/order-view.ts`                                                      | What counts as paid; batch 36 (#86)                      |
| ⬜  | Acceptance rows keyed by order id alone: two shops on one device can't both accept one id        | `platform-web/storage-dexie/database.ts:219`                                                | Merchant acceptance and inventory; batch 36 (#86)        |
| ⬜  | The automatic paid check ignores the inventory publish result                                    | `engine/merchant/merchant-payment-verification.ts:88`                                       | Merchant acceptance and inventory; batch 36 (#86)        |

### Decisions for the owner

None. The owner decided the earlier three on 2026-12-02 (D1, built in
batch 32; D2 and D6, kept), and the questions from batches 35-37 the same day
(`decisions-log.md`): money path A, B, D and E keep today's behaviour, C
(the seller's free invoice amount) gets a warning, built in batch 33; of the
batch 37 pins, A is kept and B and C were built in batch 34.

### Done

|     | Item                                                                                    | Where (now)                                               | Section / batch                                                           |
| --- | --------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------- |
| ✅  | Possible double payment after a wallet throw                                            | `engine/shop/order-payment-service.ts:2161`               | Most serious; `299068c8`                                                  |
| ✅  | Stored product deletion never blocked acceptance                                        | `engine/merchant/merchant-order-acceptance.ts:85`         | Most serious; `299068c8`                                                  |
| ✅  | Acceptance and the automatic paid check skipped the listing price                       | `engine/merchant/merchant-order-acceptance.ts:241`        | Merchant acceptance; batches 24 and 25                                    |
| ✅  | A shipping update or shipped status counted as paid                                     | `protocol/orders/order-status.ts:346`                     | What counts as paid; `01dc7734` (triage 7)                                |
| ✅  | Buyer view and summary disagreed on shipping as paid                                    | `engine/shop/order-tracking/view-model.ts:295`            | What counts as paid; `01dc7734`                                           |
| ✅  | Proof evidence checked only that the fields were present                                | `protocol/orders/order-message.ts:294`                    | What counts as paid; `01dc7734` (triage 6, 9)                             |
| ✅  | Wallet value that is not the payment secret sent as proof                               | `engine/shop/order-payment-service.ts:2003`               | Real-payment run; `d719d406`                                              |
| ✅  | Stock panel wording (publishing at once accepted by the owner)                          | `templates/sell/src/components/OrderStockPanel.tsx:192`   | Real-payment run; `d719d406`                                              |
| ✅  | Order screen copy: retry, waiting, invoice source, flashing notices                     | `templates/shop/src/lib/order-view.ts:201`                | Real-payment run; batch 1                                                 |
| ✅  | Local build's order notification linked to the live seller app                          | `engine/catalog/app-links.ts:60`                          | Real-payment run; `ee851b96`, `b4b5857f`                                  |
| ✅  | 2-3 wallet requests per cart, checkout or orders visit                                  | `react/useWallets.ts:328`                                 | Real-payment run; batch 2                                                 |
| ✅  | Untested: zap receipt watch, new address or invoice, resend, invoice pay                | `tests/buyer-order-tracking.scenario.test.ts`             | Not covered by the tests; `6cc75d8d`, batch 13                            |
| ✅  | Untested: external payment report beyond the no-signer path                             | `tests/buyer-order-tracking.scenario.test.ts`             | Not covered by the tests; `6cc75d8d`, `87fd0847`                          |
| ✅  | `accepted` and `paymentConfirmed` stay true after a cancellation (kept)                 | `protocol/orders/order-summary.ts:226`                    | What counts as paid; owner decision 2026-12-02 (D6: keep)                 |
| ✅  | Buyer's checked payment secret does not make the seller side paid (kept)                | `engine/merchant/merchant-payment-verification.ts:140`    | Real-payment run; owner decision 2026-12-02 (D2: keep)                    |
| ✅  | `createOrderLifecycle` reset the record (removed)                                       | `platform-web/storage-dexie/order-lifecycle.ts` (removed) | Buyer payment record; batch 35 (#85)                                      |
| ✅  | `patchOrderLifecycle` writes only the two notice fields, in a transaction               | `platform-web/storage-dexie/order-lifecycle.ts:1721`      | Buyer payment record; batch 35 (#85)                                      |
| ✅  | Claim-fenced paid write needs the invoice and a wallet secret                           | `platform-web/storage-dexie/order-lifecycle.ts:696`       | Buyer payment record; batch 35 (#85)                                      |
| ✅  | Wallet-success recovery needs the record's own invoice and a secret                     | `platform-web/storage-dexie/order-lifecycle.ts:1270`      | Buyer payment record; batch 35 (#85)                                      |
| ✅  | Conclusive proof with a non-matching wallet secret stays paid (kept)                    | `platform-web/storage-dexie/order-lifecycle.ts:1340`      | Buyer payment record; batch 35 (#85); owner decision 2026-12-02 (A: keep) |
| ✅  | External report: stored invoice validated; cancelled orders accepted (kept)             | `platform-web/storage-dexie/order-lifecycle.ts:1100`      | Buyer payment record; batch 35 (#85); owner decision 2026-12-02 (B: keep) |
| ✅  | Proof delivery claim needs a paid order                                                 | `platform-web/storage-dexie/order-lifecycle.ts:938`       | Buyer payment record; batch 35 (#85)                                      |
| ✅  | Zap receipt re-validated against the record's own request (`receipt_mismatch`)          | `platform-web/storage-dexie/order-lifecycle.ts:803`       | Buyer payment record; batch 35 (#85)                                      |
| ✅  | Payment claim without a lease lasts one lease from the last write; stale claim released | `platform-web/storage-dexie/order-lifecycle.ts:1382`      | Buyer payment record; batch 35 (#85)                                      |
| ✅  | No stored payment target reads `snapshot_mismatch` (the guard, kept)                    | `protocol/checkout/order-lifecycle-rules.ts:323`          | Buyer payment record; batch 35 (#85): accepted                            |
| ✅  | Payment target not replaced while another tab holds the claim                           | `platform-web/storage-dexie/order-lifecycle.ts:525`       | Buyer payment record; batch 35 (#85)                                      |
| ✅  | Legacy reconcile keeps paid and the receipt (shape with no secret kept)                 | `platform-web/storage-dexie/order-lifecycle.ts:1590`      | Buyer payment record; batch 35 (#85)                                      |
| ✅  | Failed payment on a delivered order reads `failed`                                      | `protocol/checkout/order-lifecycle-rules.ts:60`           | Buyer payment record; batch 35 (#85)                                      |
| ✅  | Refused acceptance leaves no first-use inventory row                                    | `engine/merchant/merchant-order-acceptance.ts:318`        | Merchant acceptance and inventory; batch 36 (#86)                         |
| ✅  | No-debit acceptance keeps the revision (untracked stock: any quantity, by design)       | `platform-web/storage-dexie/merchant-inventory.ts:367`    | Merchant acceptance and inventory; batch 36 (#86)                         |
| ✅  | Inventory publication returns its signing or publish failure                            | `platform-web/storage-dexie/merchant-inventory.ts:592`    | Merchant acceptance and inventory; batch 36 (#86)                         |
| ✅  | Accepted-order read scoped to the merchant                                              | `engine/merchant/merchant-order-acceptance.ts:133`        | Merchant acceptance and inventory; batch 36 (#86)                         |
| ✅  | Summary roles only from order messages that agree                                       | `protocol/orders/order-summary.ts:164`                    | What counts as paid; batch 36 (#86)                                       |
| ✅  | Paid never goes back to pending, invoiced or accepted (null kept)                       | `protocol/orders/order-status.ts:219`                     | What counts as paid; batch 36 (#86)                                       |
| ✅  | Message parser checks order tag, buyer and merchant (amount tag kept)                   | `protocol/orders/order-message.ts:348`                    | What counts as paid; batch 36 (#86)                                       |
| ✅  | No local record: own proof shows "Payment proof sent / Waiting for merchant"            | `engine/shop/order-tracking/view-model.ts:293`            | What counts as paid; batch 36 (#86); owner decision 2026-12-02 (E: keep)  |
| ✅  | Failures after a paid wallet result recorded in `lastError`                             | `engine/shop/order-payment-service.ts:1973`               | Other; batch 36 (#86)                                                     |
| ✅  | Invoice module: free amount warned on (C), mock and `delivery_unknown` kept             | `engine/merchant/merchant-invoice.ts:563`                 | Other; batch 36 (#86); owner decision 2026-12-02 (C), batch 33 (#88)      |
| ✅  | Shipping allocation: not reachable (the quote schema re-derives `amountSats`)           | `protocol/shipping/shipping-policy-allocation.ts:13`      | Other; batch 36 (#86): accepted                                           |
| ✅  | Lightning address published as typed (the fetch lowercases, LUD-16)                     | `react/useWalletAddress.ts:81`                            | Real-payment run; batch 36 (#86); owner decision 2026-12-02 (D)           |
| ✅  | Untested: the seller's order message as the app builds it                               | `engine/merchant/merchant-order-publish.ts:105`           | Not covered by the tests; batch 37 (#87)                                  |
| ✅  | Untested: the shipping-quote group wire form                                            | `protocol/orders/order-message.ts:51`                     | Not covered by the tests; batch 37 (#87)                                  |
| ✅  | Untested: the order publishers, NIP-17 wrapping, relay delivery                         | `engine/shop/order-publish.ts:380`                        | Not covered by the tests; batch 37 (#87)                                  |
| ✅  | Untested: the shipping-policy path of `buildCheckoutPricingIntent`                      | `protocol/checkout/checkout-payment.ts:174`               | Not covered by the tests; batch 37 (#87)                                  |
| ✅  | No new invoice while the last one sent can still be paid                                | `protocol/orders/merchant-order-phase.ts:178`             | What counts as paid; batch 32 (#84), owner decision 2026-12-02 (D1)       |
| ✅  | A saved paid update refused for changed labels is sent as saved                         | `engine/merchant/merchant-order-publish.ts:184`           | `known-issues.md`; batch 32 (#84), owner decision 2026-12-02 (D4)         |
| ✅  | Orders' retry says why payment was blocked (profile unheld)                             | `engine/shop/order-tracking/payment-actions.ts`           | Profile cache pruning; batch 32 (#84) (Devin #77)                         |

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

Fixed (checked 2026-12-01, `299068c8`): still in place. Now
`engine/shop/order-payment-service.ts:1786` (the wallet's outcome is unknown
from the hand-off) and `:2076` (recorded as `ambiguous`).

### Deleted-product check never fires for stored deletions

`merchant-order-acceptance.ts` ~53-57 requires `isVerifiedNostrEvent(deletion)`.
That check is by object identity (a WeakSet in `verified-public-event.ts`
~137). Deletion records read back from `db.productTombstones` (~213) are fresh
copies, so they never match, and "Known deletion evidence blocks this product."
(~226) cannot be reached in practice. A merchant can accept an order for a
product they have deleted.

Fix: the stored deletion is checked by its signature
(`isValidSignedPublicNostrEvent`), as the product write path already does.

Fixed (checked 2026-12-01, `299068c8`): still in place. Now
`engine/merchant/merchant-order-acceptance.ts:85` and `:290`. Since batch 23
the stock transaction also refuses a deletion stored while acceptance was
checking (`platform-web/storage-dexie/merchant-inventory.ts:293`).

## Buyer payment record (`order-lifecycle.ts`)

- `createOrderLifecycle` (130-142) replaces the whole record, including paid
  state and proof, and resets `createdAt`. Now
  `platform-web/storage-dexie/order-lifecycle.ts:81`.
  Note (2026-12-01): only tests call it today; checkout stages the record
  through `order-relay-delivery-repository.ts`, which keeps an existing
  compatible record. It is still exported (`internal.ts`), so it stays open.
- `patchOrderLifecycle` (2033-2044) has no guard and no transaction. It can set
  paid, turn paid into failed (payable again), and lose concurrent updates. Now
  `platform-web/storage-dexie/order-lifecycle.ts:1711`.
- `patchClaimedOrderLifecyclePayment` (1061) lets the claim owner mark an order
  paid with no invoice or preimage. Now
  `platform-web/storage-dexie/order-lifecycle.ts:695`.
- `recordOrderPaymentWalletSuccessRecovery` (1570) has no claim or state
  guard. It marks cancelled or unclaimed orders paid with any strings. Now
  `platform-web/storage-dexie/order-lifecycle.ts:1260`; since `7f0bc1b7` it
  also records whether the secret matches the invoice (`paymentEvidence`),
  but it still marks paid.
- The conclusive-proof checks (1636-1665) accept any non-empty preimage,
  without checking it against the payment hash. Now
  `platform-web/storage-dexie/order-lifecycle.ts:1330-1357`.
- `claimExternalOrderPaymentProof` (1407) marks paid on the buyer's word,
  accepts any stored string as the invoice, and works on cancelled orders. Only
  `completed` is excluded (1514). Now
  `platform-web/storage-dexie/order-lifecycle.ts:1090` (`completed` at
  `:1204`); `87fd0847` and `19d2be24` added a report from the unclear state,
  for that attempt's own invoice (amount and payment hash checked).
- `claimOrderPaymentProofDelivery` (1303) does not check that the order is
  paid. Now `platform-web/storage-dexie/order-lifecycle.ts:928`.
- `recordObservedOrderPaymentReceipt` (1168) marks paid on a matching
  `zapRequestId` alone. Now
  `platform-web/storage-dexie/order-lifecycle.ts:793`.
- `reconcileInterruptedOrderPayment` (1678): a missing lease timestamp counts
  as expired (1697-1702). The `not_interrupted` result (1823) leaves a stale
  `paymentClaimId`, so the order can never be claimed again. Now
  `platform-web/storage-dexie/order-lifecycle.ts:1372` (lease at `:1392`,
  `not_interrupted` at `:1521`).
- `paymentTargetsEqual` (460-470): a record without `paymentTarget` always
  returns `snapshot_mismatch`. Now
  `protocol/checkout/order-lifecycle-rules.ts:323`.
- `replaceOrderPaymentTarget` (890) is allowed while another tab holds the
  claim, if the status reads failed. Now
  `platform-web/storage-dexie/order-lifecycle.ts:524`; the rule is
  `protocol/checkout/order-lifecycle-rules.ts:396`.
- Legacy reconcile (1906): paid + pending + invoice stays paid without proof
  (1975-1996); paid + pending without invoice goes back to failed and payable
  (1998-2011); restoring an attempt drops `zapReceiptId`. Now
  `platform-web/storage-dexie/order-lifecycle.ts:1580` (`:1657`, `:1676`,
  `:1605`).
- `deriveOrderLifecyclePhase`: a failed payment on a delivered order reads
  `in_progress`. Now `protocol/checkout/order-lifecycle-rules.ts:60`.

## Merchant acceptance and inventory

- Fixed (known-issues-24, ported from #59; checked 2026-12-01, now
  `engine/merchant/merchant-order-acceptance.ts:241` and `:311`): acceptance
  compares the order's price with the signed listing
  (`protocol/orders/order-price-binding.ts`).
  Fixed (known-issues-25; checked 2026-12-01, now
  `engine/merchant/merchant-payment-verification.ts:67`): the automatic
  payment check no longer skips it.
  Before publishing paid for an order not yet accepted, it accepts the order
  as Confirm payment does (price check at the seller's current rate, stock
  set aside once, listing published) and leaves an order acceptance refuses
  for the seller, with no paid message (see known-issues.md, "From the
  seller orders screen").
- A first-use inventory row is created even when acceptance then fails for
  insufficient stock. Now `engine/merchant/merchant-order-acceptance.ts:318`
  (first-use recovery) and
  `platform-web/storage-dexie/merchant-inventory.ts:378` (the refusal).
- Untracked stock accepts any quantity and still bumps the revision. Now
  `platform-web/storage-dexie/merchant-inventory.ts:367` and `:390`.
- `resumeMerchantInventoryPublication` swallows signing failures
  (`merchant-inventory.ts` ~520) and publish errors (~545). Now
  `platform-web/storage-dexie/merchant-inventory.ts:619` and `:643`. Since
  batch 2 the Orders screen reads the pending count back after each action
  and shows "Inventory publication needs retry"; the error itself is still
  dropped.
- `readMerchantAcceptedOrder` reports another merchant's acceptance with the
  same order id as a conflict error. Now
  `engine/merchant/merchant-order-acceptance.ts:133` (the error at `:149`).

## What counts as paid

- Fixed (checked 2026-12-01, `01dc7734`, triage 7; now
  `protocol/orders/order-status.ts:345`): `order-status.ts`
  `isMerchantOrderPaid` (339-345) treats a shipping update, or status
  shipped / complete / delivered, as paid.
- Accepted (owner's decision 2026-12-02, D6: keep, `decisions-log.md`;
  until refunds exist it is the only sign that a refund is owed):
  `order-summary.ts` ~208-213: `paymentConfirmed` and `accepted` use `.some`
  over every status ever seen, so they stay true after cancellation. Merchant
  "paid" needs no evidence from the buyer. Now
  `protocol/orders/order-summary.ts:223`. The merchant's confirmation
  counting as paid is the owner's ruling (`decisions-log.md`, 2026-11-23).
- Fixed (checked 2026-12-01, `01dc7734`; now
  `engine/shop/order-tracking/view-model.ts:295`): the summary does not set
  `paymentConfirmed` from a shipping update, but the buyer's view does
  (`apps/market/src/lib/order-view.ts` ~584-585). The two disagree.
- Without explicit participants, buyer and merchant roles come from the first
  order message in the array (`order-summary.ts` 133-137). Now
  `protocol/orders/order-summary.ts:161-165`.
- `getEffectiveMerchantOrderStatus` (217) returns null, not "pending", when
  there are no status updates. A later "accepted" replaces "paid". Now
  `protocol/orders/order-status.ts:218` (null at `:224`, replaced at `:290`).
- Fixed (checked 2026-12-01, `01dc7734`, triage 6 and 9; now
  `protocol/orders/order-message.ts:294`): `hasPaymentProofEvidence`
  (`orders.ts` ~296-310) checks only that proof fields are present. An
  unknown verification state no longer counts, and a payment secret counts
  only when it hashes to the invoice's payment hash.
- The message parser does not compare the order id in the tag with the one in
  the payload, the payload's buyer and merchant with the message's author and
  recipient, or the amount tag with the invoice. Now
  `protocol/orders/order-message.ts:348`.
- With no local record, the buyer's view shows paid from the buyer's own proof
  message. Now `engine/shop/order-tracking/view-model.ts:293-298`; since
  `01dc7734` the proof counts only when its secret matches the invoice or it
  names a zap request and receipt. Since batch 29 (#76) the order page names
  this evidence ("Paid: your payment proof matches the invoice"); what counts
  as paid is unchanged.
- Decided 2026-12-02 (D1, `decisions-log.md`; open, not built yet): block a
  new invoice while the last one sent can still be paid, allow one after it
  expires, and keep resend. Found on 2026-11-22:
  `apps/merchant/src/lib/order-phase.ts` 231: `canMerchantIssueOrderInvoice`
  ignores `invoiceSent`, and `getMerchantOrderActions` offers "confirm payment"
  with no buyer evidence once an invoice is sent. Now
  `protocol/orders/merchant-order-phase.ts:178` and
  `protocol/orders/order-status.ts:779`. Confirming payment with no buyer
  evidence is accepted: the owner allowed it even before an invoice
  (`decisions-log.md`, 2026-11-30).

## Other

- `apps/market/src/lib/order-payment-service.ts`: failures of
  `savePaymentAttempt` (~1925), proof publishing (~1991) and
  `updatePaymentAttempt` are swallowed. Now
  `engine/shop/order-payment-service.ts:1889`, `:1979` and `:1986`.
- `apps/merchant/src/lib/merchant-invoice.ts`: the amount comes only from the
  caller; the module never sees the order total. Mock-payments mode ignores the
  selected source and skips validation. `delivery_unknown` has no exit until
  the invoice expires. Now `engine/merchant/merchant-invoice.ts:561`, `:252`
  and `:520`. Since batch 24 the seller screen pre-fills the amount from the
  signed listing (`react/useMerchantInvoiceForm.ts:121`); the module still
  takes the caller's amount. Since batch 29 (#76) mock mode checks an invoice
  the seller pastes (it must be a regtest invoice for the amount shown) and
  sends it as pasted; generated sources (wallet, Lightning address, WebLN,
  NWC) still send the mock invoice unchecked.
- `protocol/shipping` allocation: `amountSats` wins over `amountMinor` and
  currency with no comparison between them. Now
  `protocol/shipping/shipping-policy-allocation.ts:13-15`.

## Found by the real-payment run

One 21-sat pay-now order was paid from an NWC wallet on 2026-11-22, with all
commerce events on a local relay. The order completed on both sides. Payer and
payee were the same wallet account, so no fee and no balance change were
observed, and the run does not prove settlement between two parties.

- Fixed (checked 2026-12-01, `d719d406`; now
  `engine/shop/order-payment-service.ts:1918`):
  **The buyer's payment proof cannot be verified by a merchant.** The wallet
  returned a UUID as the preimage. `packages/core/src/wallets/nwc/nwc.ts`
  ~286-290 accepts any non-empty string, so it was stored and sent as proof
  with no check against the invoice's payment hash. Whether a UUID is specific
  to same-account transfers at this provider is not confirmed.
  Fixed the same day: a value that does not hash to the invoice's payment hash
  is no longer sent as proof. The order is still paid, the wallet's value stays
  in the local record, and the receipt tells the merchant to verify.
  (`wallets/nwc/nwc.ts:297` still accepts any non-empty string.)
- Accepted (owner's decision 2026-12-02, D2: keep, `decisions-log.md`;
  only the seller's wallet check or the seller's click marks an order
  paid): **The merchant app never reads the preimage.** Its only
  verification is `lookup_invoice` through the merchant's own NWC wallet
  (`apps/merchant/src/lib/merchant-payment-verification.ts` 45-102, 257-276).
  With no merchant wallet connected, "Payment Proof Received" is a claim and
  the merchant confirms by hand. Now
  `engine/merchant/merchant-payment-verification.ts:140` (lookup at `:195`).
  Since `01dc7734` the seller side checks a buyer's secret against the
  invoice (`protocol/orders/order-message.ts:294`) before showing "Payment
  proof received", but only the seller's wallet or the seller's hand marks
  the order paid.
- Fixed (checked 2026-12-01, `d719d406`; now
  `templates/sell/src/components/OrderStockPanel.tsx:189`):
  **Stock is published without the stated approval.**
  `apps/merchant/src/components/OrderStockPanel.tsx` ~190 says quantities do
  not change public listings "until you approve and sign each update", but
  "Confirm payment" published the reduced stock on its own.
  Fixed the same day by correcting the wording; the behaviour is unchanged
  and belongs to the order-of-steps setting. The owner later ruled that manual
  payment confirmation publishes the stock change at once (`decisions-log.md`,
  2026-11-24).
- Fixed (checked 2026-12-01, batch 1, `799fda21`; the invoice wording now at
  `templates/shop/src/lib/order-view.ts:200`): Copy: "Retry acceptance
  publication" is always shown
  (`apps/merchant/src/routes/orders.tsx` ~3014-3026); the buyer's header reads
  "Waiting for merchant" after the merchant confirmed
  (`apps/market/src/lib/order-view.ts` ~1200-1213); pay-now says "Merchant
  returned a Lightning invoice" when the Lightning address provider did
  (~791); "some recent order updates may be missing" and "Finish order
  recovery" flash right after a successful payment.
- Fixed (checked 2026-12-01, `ee851b96` and `b4b5857f`; now
  `engine/catalog/app-links.ts:60`): the order notification links to
  `https://sell.conduit.market/...` from a local build
  (`packages/core/src/app-links.ts` ~17). The seller app's address comes from
  the store settings (empty in the template), and mock mode or the local test
  relay never falls back to it.
- The Lightning address is published lowercased. Now
  `react/useWalletAddress.ts:81`; also open in `known-issues.md`.
- Fixed (checked 2026-12-01, batch 2; now `react/useWallets.ts:328`): the
  buyer app sends 2-3 wallet requests on each visit to cart, checkout or
  orders. A balance read in the last 30 s is reused across routes.

Not exercised: the order-first flow with a real payment, automatic merchant
verification (needs a merchant wallet), and payment between two different
accounts.

## Profile cache pruning (batch 30, 2026-12-02)

Batch 30 (#77, merged by #82) prunes the profile cache to the newest 5,000
rows. A merchant's profile carries the Lightning address checkout pays, so
Devin's reviews of #77 found two ways pruning could reach the money path.
Both were fixed before the merge.

- Fixed (`35e38f55`): pruning could bring back a Lightning address the
  merchant had replaced. Once the newer profile's row was pruned, a relay
  that still served the older profile made checkout accept its address.
  Before pruning deletes a profile row, it now keeps that row's event id and
  time in a new `profileFrontiers` table (database version 2), which is
  never pruned. Reads and writes reject any profile older than the kept
  frontier, including one whose newer version removed the address, and
  checkout's fresh read reports such a read unconfirmed instead of taking
  its address (`platform-web/storage-dexie/profile-repository.ts`).
- Fixed (`fb39b505`): a payment retry treated a kept frontier with no
  profile content behind it as "no profile" and could pay the saved address.
  The selected context now carries it as `unheldFrontier`; the address check
  returns `current_profile_unheld` and stops before any wallet call ("The
  merchant's newest profile could not be read from relays…"). Retry
  admission, its relay read and the final fence (now a transaction over
  `profileFrontiers`) all see it. A relay read in the same attempt that
  returns a profile at least as new pays as before; a merchant the device
  has never seen is unchanged (`engine/shop/order-payment-address.ts`,
  `engine/shop/order-payment-service.ts`).
- Caveat across versions: a tab still running version-1 code does not know
  about frontiers. After a prune it can write an older profile row for that
  merchant; version-2 code then treats the merchant's newest profile as
  unheld and stops the payment until a relay read returns a profile at least
  as new. This fails safe: no payment goes to the older address. The same
  case makes the seller's own invoice issuance and profile edit refuse until
  a fresh read (open in `known-issues.md`).
- Fixed in batch 32 (#84; was open, Devin #77): when the address check returns
  `current_profile_unheld`, `retryBuyerOrderPayment` on Orders falls
  through to the retry service and drops its error, so no payment starts
  (safe) but the buyer isn't told why. It should show the "newest profile
  could not be read" message. Orders' retry now shows it, and the
  `not_eligible` reason, before any service or wallet call.

## Not covered by the tests

- The order message as the apps actually build it. The buyer's is assembled
  inline in `apps/market/src/routes/checkout.tsx` ~2288-2314 and the merchant's
  in a private function in `merchant-order-publish.ts` ~133-160. The tests
  rebuild both shapes instead of calling that code. Now the buyer's half is
  covered: core builds it (`engine/shop/checkout-session/place-order.ts:193`,
  `pay-now.ts:336`) and `tests/checkout-session.scenario.test.ts` checks what
  it sends (`891c6cc6`). The merchant's is still private
  (`engine/merchant/merchant-order-publish.ts:105`) and the seller scenario
  tests rebuild its tags.
- The shipping-quote group wire form. Now
  `protocol/orders/order-message.ts:51` (`serializeOrderRumorContent`) and
  `:75`; the tests still send only orders without shipping quotes.
- Publishing: `publishBuyerOrderMessage`, `publishMerchantOrderMessage`,
  paid-confirmation replay, NIP-17 wrapping, relay delivery. Now
  `engine/shop/order-publish.ts:376` and
  `engine/merchant/merchant-order-publish.ts:281`, both still replaced by
  fakes in the scenario tests. Paid-confirmation replay has tests since
  batches 10, 13 and 15 (`tests/paid-confirmation-delivery-mode.test.ts`), and
  parts of relay delivery since batches 5, 7 and 8.
- Fixed (checked 2026-12-01, `6cc75d8d` and batch 13; covered by
  `tests/buyer-order-tracking.scenario.test.ts` and
  `tests/zap-receipt-wait-deadline.test.ts`): `observeOrderPublicZapReceipt`,
  payment with an updated address or renewed invoice, `resendOrderProof`,
  `prepareMerchantInvoicePaymentAction`. The scenario tests run the real
  payment service for each.
- Fixed (checked 2026-12-01, `6cc75d8d` and `87fd0847`; covered by
  `tests/buyer-order-tracking.scenario.test.ts`): `submitExternalPaymentProof`
  beyond its no-signer failure path. Reports of an expired or an unclear
  order's invoice, twice and from two tabs, are tested (T8, T11).
- Fiat conversion and shipping-policy paths of `buildCheckoutPricingIntent`.
  Now `protocol/checkout/checkout-payment.ts:173`. A dollar-priced item's
  quote is exercised since batch 14
  (`packages/core/tests/checkout-pricing-preview.test.ts`); the
  shipping-policy path is not.
- Merchant payment automation, React and route code, behaviour across tabs.
  The automatic check's decisions are covered since batch 25 (scenario cases
  T5b) and the Orders hooks since batch 19
  (`packages/core/tests/orders-hooks-wiring.test.ts`); the automation hook
  (`react/useMerchantPaymentAutomation.tsx`), the routes and most cross-tab
  behaviour are not.

## Batches 32 and 35-37 (2026-12-02)

Merged on `main`: batch 32 (#84) and money-path batches 35 (#85), 36 (#86)
and 37 (#87), merged together locally first (gate green, 1,079 tests), then
C1 (#92). Each behaviour change has a test that fails before it; batch 37
adds tests only. The owner's decisions of 2026-12-02 are in
`decisions-log.md`.

- Batch 32 (#84): no new invoice while one the order's messages say was sent
  can still be paid (D1); a saved paid update whose send failed is sent as
  saved when only the seller app's `client` labels changed (D4); Orders'
  retry says why a payment was blocked (Devin #77).
- Batch 35 (#85), the buyer's payment record: `createOrderLifecycle` is
  removed; `patchOrderLifecycle` writes only `checkoutRecoveryPending` and
  `deliveryNotice`, in one transaction; a claim-fenced paid write needs the
  invoice and a non-empty secret; wallet-success recovery needs the record's
  own handed-off invoice and a secret (no claim or state check on purpose: a
  payment that went through stays paid); an external report's stored
  invoice must be for the order total and match any recorded hash; a proof
  delivery claim needs a paid order; a zap receipt is re-validated against
  the record's own zap request, invoice, amount, LNURL, signer and deadline
  (`receipt_mismatch`); a claim without a lease lasts one lease from the
  record's last write, and an expired claim with nothing to recover is
  released; a payment target is not replaced while another tab holds the
  claim; legacy reconcile keeps paid and the saved receipt; a failed payment
  on a delivered order reads `failed`. Kept: no stored target reads
  `snapshot_mismatch` (the retry saves the target before claiming); paid
  with proof pending and an invoice but no secret (the shape older code
  saved for a buyer's report). Decided: conclusive proof with a
  non-matching wallet secret stays paid (A: a real NWC wallet returned a
  UUID for a real payment); external reports on cancelled orders are still
  accepted (B: the signal that a refund is owed).
- Batch 36 (#86), acceptance, inventory and what counts as paid: a refused
  acceptance leaves no first-use inventory row; an acceptance that debits
  nothing keeps the revision (untracked stock still accepts any quantity,
  by design); inventory publication returns its signing or publish failure
  and keeps the job; `readMerchantAcceptedOrder` is scoped to the merchant;
  summary roles come only from order messages that agree; paid never goes
  back to pending, invoiced or accepted; an order message whose order tag,
  buyer or merchant disagrees with its tags, author or recipient is
  refused; failures after a paid wallet result go to the order's
  `lastError`; the Lightning address is published as typed. Kept: a null
  status with no updates (read as pending everywhere); the invoice module's
  mock mode and `delivery_unknown`; shipping allocation (not reachable: the
  quote schema re-derives `amountSats`). Decided: the seller may set any
  invoice amount, and the form warns when it differs from the order total
  (C, built in batch 33, #88); the invoice fetch keeps lowercasing the
  Lightning address (D, LUD-16); with no local record the buyer's own proof
  shows "Payment proof sent / Waiting for merchant" (E).
- Batch 37 (#87), tests only, on the real code with only relays faked: the
  seller's order message for each status; the shipping-quote group wire
  form; both order publishers (NIP-17 seal and wrap, inbox routing, relay
  refusals, the staged checkout path); the shipping-policy path of
  `buildCheckoutPricingIntent`; payment automation across two tabs sharing
  one database (engine level; the React hook and routes are still
  untested). Pinned and decided: a tampered quote priced by
  `buildCheckoutPricingIntent` is kept (A: re-preparing the cart and the
  order schema guard it; the pinned test is a tripwire); the order schema
  re-derives each line's shipping share (B) and the tab that loses a
  payment-automation race counts the order as confirmed (C), both built in
  batch 34 (#89).
- C1 (#92): the seller's checks take shipping only from the seller's signed
  shipping-policy quote, never the buyer's figure (the `known-issues.md`
  row). An order whose shipped lines have no quote is not confirmed
  automatically and gets no invoice prefill; the seller confirms it by hand.
  For 0.1.0 that includes fixed per-listing and coordinated shipping
  (owner, 2026-12-02).
- Logged (Open rows): other refusals before a retry claim ("Order payment
  state is unavailable.", "Payment details no longer match the delivered
  order.", "This order already has an active or completed payment state.",
  a changed session) go to runtime state and are not shown, because
  `retryBuyerOrderPayment` ignores that state's error; no wallet is called
  (batch 32). Proof-claim leases still treat a missing lease as expired;
  `getNextOrderPaymentLeaseExpiry` doesn't know the last-write fallback, so
  a claim without a lease is re-checked only on the next refresh;
  `submitExternalPaymentProof` returns silently when the claim is refused,
  now including an invalid stored invoice (batch 35). With no local record
  and a proof, the shop's timeline shows "Payment sent" waiting while
  "Receipt sent" is complete (cosmetic); acceptance rows are keyed by order
  id alone, so two shops on one device can't both accept the same order id;
  the automatic paid check ignores the inventory publish result (batch 36).
