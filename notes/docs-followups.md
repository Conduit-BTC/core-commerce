
## From batch 30 second fix-up (fb39b505, Devin re-review on #77)
- Fixed: an order retry treated a kept profile frontier without content as "no profile" and could pay the saved address after the device had seen a newer merchant profile (row pruned, or rewritten older by a version-1 tab). Admission, its relay read and the final fence now read the frontier with the row and stop with "The merchant's newest profile could not be read from relays…".
- Fixed: network profile search checks the frontier through loadCachedProfileRowsByPubkey.
- Open, display only: unscoped local profile scan (forEachCachedProfilePage) reads only profiles; a row a version-1 tab rewrote older can still show its older name in local search.
- Open, fails safe: seller's own invoice issuance and profile edit refuse until a fresh read when their own row is older than the kept frontier (only after a version-1 tab rewrites it).
- Answered (by design): #75 the 9 s cap covers only the wait for checkout's earlier inbox lookup; the publish's own lookup is inside the 60 s send limit (worst case ~69 s).

## Owner decisions 2026-12-02
- #77 database-connection state: keep it as the `<html data-database-connection>` attribute, no new root export (root API stays 608). Owner chose (a).
- D1 second invoice: (a) block a new invoice while the last sent one can still be paid; allow after expiry; resend still works. [build, small, money path]
- D2 buyer preimage: (a) keep; only the seller's wallet check or click marks paid. [close, no work]
- D3 unknown insufficient-funds code: (a) capture the real code in the next paid run, map it if it is a refusal; meanwhile show the wallet's code on the unclear screen. [build small part now; capture on next run]
- D4 paid-message retry after label change: (c) send the saved message as saved (old labels). [build, small, money path]
- D5 price quote: (b) send in neither flow; coordinated shipping stays out. [build, small]
- D6 cancelled paid order keeps accepted/paid: (a) keep. [close, no work]
- D7 same cart while pay-now order pending: (a) keep the block. [close, no work]
- D8 unusable relays on retry: (a) "Contact the seller, or discard this unsent order and order again" with a Discard button. [build, medium]
- D9 set-aside cart item: (a) one-line notice in the cart. [build, small]
- D10 empty shop: (b) empty page says where to add sellers + (c) accept npub keys. [build, small]
- D11 tip wording: (a) neutral, or from the store's tip-message setting. [build, small]
- D12 guest tips: (a) leave; document in the settings guide. [doc, small]
- D13 stuck replace-and-delete change: leave until a seller hits it, then (d) manual discard button. [deferred; stays open as watch item]
- D14 stale relay-settings review: (a) last save wins. [close, no work]
- D15 template lockfile: (a) ship a lockfile with new shops. [build, medium]
- D16 deploy profiles: (c) remove Conduit's project names. [build, small]

## Batch 32 (53575e51)
- Fixed: D1 (money-path row + known-issues row), D4 (both), D5, D3 display part, Devin #77 retry message (money-path row), Devin #82 mock network test (known-issues row).
- Still open (D3): capture the empty-wallet code in the next paid run.
- New: a wallet sending a non-uppercase NIP-47 code shows no code on the unclear screen (kept in lastError).
- New (money path, minor): other refusals the payment service makes before claiming a retry ("Order payment state is unavailable.", "Payment details no longer match the delivered order.", "This order already has an active or completed payment state.", session-changed) are put in runtime state and not shown, because retryBuyerOrderPayment ignores that state's error. No wallet is called.
- New: a device with only the order history can't resend the sent invoice (it has no saved bytes); the notice says to resend from the device that made it.

## Money-path batch 35
- Fixed: items 1,2,3,4,7,8,9,11,13; 12 (b,c; (a) kept as the old report shape); 6 in part (stored invoice validated). 10: no change (snapshot guard intended; retry saves the target first).
- Decision (owner): item 5 conclusive proof with a non-matching secret (keep restoring paid, or hold unclear); item 6 reports on cancelled orders (refund-owed signal).
- New: proof-claim leases still treat a missing lease as expired (order-lifecycle.ts ~832, 964, 1310, 1596, 1601); getNextOrderPaymentLeaseExpiry doesn't know the last-write fallback (lease-less claim re-checked only on next refresh); submitExternalPaymentProof returns silently when the claim is refused (now incl. invalid stored invoice) — buyer gets no message.
- Owner decisions 2026-12-02 (money path, from batch 35): A) conclusive proof with a non-matching wallet secret: keep restoring paid (a real NWC wallet returned a UUID for a real payment) -> close item 5 as decided-keep. B) external payment reports on cancelled orders: keep accepting (refund-owed signal, with D6 and the refunds ruling) -> item 6 closes (stored invoice now validated; buyer's word is the 2026-11-24 ruling).

## Money-path batch 36 (8f33b3b7)
- Fixed: 1,2 (revision; untracked any-quantity kept by design),3,4 (read scoped; accept same id still refused),5,6 (paid never goes back; null kept),7 (order id/buyer/merchant; amount tag kept),8 (no record: proof shows "Payment proof sent"),9 (lastError),12. 11: not reachable (quote schema re-derives amountSats). 10: mock/delivery_unknown kept; seller's free invoice amount -> owner decision.
- New: lnurl.ts:195 lowercases the address when fetching (LUD-16 names are lowercase-only) -> decision; shop timeline with no record + proof: "Payment sent" waiting while "Receipt sent" complete (cosmetic); acceptance rows keyed by order id alone (two shops on one device can't both accept the same order id); automatic paid check ignores the inventory publish error (merchant-payment-verification.ts:82).
- Integration: #84 + #85 + #86 merged together locally: gate green, 1,079 tests.
- Owner decisions 2026-12-02 (money path, from batch 36): C) seller invoice amount: keep free, but the form warns when it differs from the order total and says the buyer's app will refuse it [build, small: batch 33]. D) Lightning address fetch: keep lowercasing (LUD-16) [close]. E) buyer view with no local record: keep "Payment proof sent / Waiting for merchant" [close, confirmed].

## Money-path batch 37 (tests only)
- Fixed (tested): all five "Untested:" rows; hook render and routes still untested (area 5, engine-level only).
- PINNED for owner: (1) buildCheckoutPricingIntent prices a tampered quote (guarded by re-prepare and the order schema); (2) order schema accepts a reshuffled shipping split within a group (only totals checked); (3) the losing tab in a payment-automation race shows "Private message is already staged; retry the saved delivery" (no double confirmation).
- Owner decisions 2026-12-02 (from batch 37 pins): A) tampered quote in buildCheckoutPricingIntent: keep (guarded upstream; pinned test as tripwire) [close]. B) order schema checks the per-line shipping split (re-run allocation) [build, small]. C) race-losing tab treats "already staged" as confirmed by the other tab [build, small].
- Owner decisions 2026-12-02 (config): low-stock buffer = shop setting inventory.lowStockBuffer (default 0 = off), switch to Send order for any seller when a purchase would leave fewer units; separate seller-app warning threshold (default 5). Template relays: core has no built-in relays; the template's config/env names relay.conduit.market as its default, visible and editable; Conduit's full registry in the conduit/ overlay.
- Owner 2026-12-02: fixed per-listing shipping (fixed_standard) and coordinated shipping count as unpriced in the seller's checks for 0.1.0 (seller confirms by hand); follow-up: the seller's checks read their own fixed-rate option.
