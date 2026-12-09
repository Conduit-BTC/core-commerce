# Known issues

Bugs and rough edges found during the restructure and deliberately not fixed
yet. Money-path items are in `money-path-findings.md` and are not repeated
here.

## Summary (2026-12-03)

49 open · 3 decisions · 275 completed

⬜ is still open or waiting for the owner, ✅ is fixed, gone or decided. The
last column names the section below where the item was logged (Open,
Decisions) or where it was fixed (Completed); the details are there. Every
Open and Decisions row was rechecked against the code on `main` on
2026-12-01 (after batch 26, #72, and #71) and updated on 2026-12-02 for
batches 27-31 (#74, #75, and #82, which carried #76-#78), the pins #79 and
#81, and the owner's decisions of 2026-12-01 and 2026-12-02. Updated again
on 2026-12-03 for batches 32-34 (#84, #88, #89), money-path batch 36 (#86),
configuration C1-C5 (#92, #94, #95, #91, #96), the Bun types (#93) and the
packaging PR (#97). A "Batch 23 (Devin …)" value means the item was logged
during batch 23, not fixed there. A "Watch:" row waits until it is seen.
The sections below are the history.

Release scope (owner, 2026-12-02): only critical issues are fixed before
the first npm release, `@conduit-markets/core` 0.1.0, and fixes froze at
batch 34. Every Open row waits until after 0.1.0, except the three that
need a paid run (coinos's missing payment secret, buyer proof verification
with a real wallet, the empty-wallet code), which wait for the next paid
run.

Money-path items: 8 open, see `money-path-findings.md` (Checklist).

### Open

|     | Item                                                                                                   | Where                                                            | Logged in                                    |
| --- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | -------------------------------------------- |
| ⬜  | Refunds not built (owner: log it, do not build now)                                                    | cancel dialog, order status                                      | Status review 2026-11-30                     |
| ⬜  | Mock mode has no buyer payment path                                                                    | shop: order payment                                              | Order and payment runs                       |
| ⬜  | coinos returns no payment secret; shop payment stays unclear                                           | NWC wallet (coinos)                                              | Payment runs 2026-11-24, -25, -30            |
| ⬜  | Buyer proof verification never run with a real wallet                                                  | `merchant-payment-verification.ts`                               | Order and payment runs                       |
| ⬜  | Buyer not told their receipt had no verifiable proof                                                   | shop: order page                                                 | Order and payment runs                       |
| ⬜  | Cart storage failure keeps the tab in memory until reload (batch 28 fix reverted; six design notes)    | `shopping-cart-repository.ts`                                    | Other refactor's notes; batch 28 (Devin #75) |
| ⬜  | Reads allow private `wss` hosts for foreign read grants                                                | relay reads                                                      | Real-payment run 2026-11-24                  |
| ⬜  | A mistyped `VITE_LIGHTNING_NETWORK` passes the template build                                          | `scripts/templates/check_template.ts`                            | Batch 23 (Devin #38)                         |
| ⬜  | Listing job held only by a missing shipping ACK stays due                                              | `engine/merchant/product-listing-delivery.ts`                    | Batch 23 (Devin #43)                         |
| ⬜  | Two seller tabs can both send a listing pair past backoff or cap                                       | `storage-dexie/product-listing-outbox-repository.ts`             | Batch 23 (Devin #43)                         |
| ⬜  | No allowed relay also skips a deletion job's local tombstone repair                                    | `engine/merchant/product-deletion-delivery.ts`                   | Batch 23 (Devin #44)                         |
| ⬜  | Shipping draft cleared with no owner check; kept after a late accept                                   | `engine/shop/checkout-session/`                                  | Batch 23 (Devin #47)                         |
| ⬜  | An old account's refetch can abort the new account's Network read                                      | `react/useAccountNetworkPreferences.ts`                          | Batch 23 (Devin #52)                         |
| ⬜  | Files over 500 lines still grow (invoice module, batches 23-25)                                        | `engine/merchant/merchant-invoice.ts` and others                 | Batch 23 (Devin #52)                         |
| ⬜  | Saved wallet that lost `pay_invoice` gets only the stale-wallet text                                   | `protocol/checkout/checkout-eligibility.ts`                      | Batch 23 (Devin #57)                         |
| ⬜  | Seven test gaps from Devin's review (listed under batch 23)                                            | `tests/`, `packages/core/tests/`                                 | Batch 23 (Devin)                             |
| ⬜  | No invoice prefill for orders past the 100-product lookup                                              | `react/useMerchantOrders.ts`                                     | Seller orders screen (batch 24)              |
| ⬜  | Accepted order's invoice prefill blank after a listing price rise                                      | `react/useMerchantInvoiceForm.ts`                                | Seller orders screen (batch 24)              |
| ⬜  | Payment price blocker can be stale until Orders is refreshed                                           | sell: Orders                                                     | Seller orders screen (batch 24)              |
| ⬜  | Two seller tabs, a check in one and Confirm payment in the other, can both publish paid                | `engine/merchant/merchant-order-action.ts`                       | Seller orders screen (batch 25)              |
| ⬜  | Two acceptance publications at once can sign one listing twice                                         | `storage-dexie/merchant-inventory.ts`                            | Seller orders screen (batch 25)              |
| ⬜  | "Wallets: Needs completion" ignores a working receiving wallet                                         | sell: home, header                                               | Template-pair run (2026-12-01)               |
| ⬜  | Invoice error hides which receiving wallet failed (stale default)                                      | `engine/merchant/fulfilment/invoice-actions.ts`                  | Template-pair run (2026-12-01)               |
| ⬜  | Extension account switch silently changes the other tab's account                                      | shop and sell: sign-in                                           | Template-pair run (2026-12-01)               |
| ⬜  | Messages count in the header stays after the messages are read                                         | shop and sell: header, Messages                                  | Template-pair run (2026-12-01)               |
| ⬜  | Inbox setup records relay acknowledgments only after all answer                                        | `engine/account/account-network-mutation.ts`                     | After the merge (Devin #60)                  |
| ⬜  | Fiat invoice prefill blank on another device after acceptance                                          | `react/useMerchantInvoiceForm.ts`                                | After the merge (Devin #61)                  |
| ⬜  | Accept-first safeguard: cross-tab cancel, no Retry, stale notice                                       | `engine/merchant/merchant-payment-verification.ts`               | After the merge (Devin #68)                  |
| ⬜  | Invoice suggestion not recomputed as the exchange rate ages                                            | `react/useMerchantInvoiceForm.ts`                                | After the merge (batch 26)                   |
| ⬜  | Fiat acceptance in a hidden tab waits for the rate to refresh                                          | `react/useBtcUsdRate.ts`, sell Orders                            | After the merge (batch 26)                   |
| ⬜  | Tracked cart removal is once only while its id is among the last 32                                    | `protocol/cart/cart-repository-rules.ts`                         | After the merge (batch 26)                   |
| ⬜  | A tab with no stored cart still matches recovery by content                                            | `engine/shop/order-tracking/recovery-actions.ts`                 | After the merge (batch 26)                   |
| ⬜  | Waiting for a paid run: capture the empty-wallet code (D3; the wallet's code shows since batch 32)     | NWC wallets, shop: order payment                                 | Owner decision 2026-12-02 (D3)               |
| ⬜  | Watch: stuck paired-deletion stage; a discard button once a seller hits it                             | `storage-dexie/local-product-write.ts`                           | Owner decision 2026-12-02 (D13)              |
| ⬜  | `withTimeout` in protocol runs real timers (no clock port yet)                                         | `protocol/kernel/timeout.ts`                                     | Batch 27 (Devin #74)                         |
| ⬜  | Seller with no inbox list: the send looks it up again, past the 9 s cap                                | `engine/shop/checkout-session/relay-time-limit.ts`               | Batch 28 (Devin #75)                         |
| ⬜  | Follow-list re-read rule sits in the shop template, not core                                           | `templates/shop/src/lib/marketBrowseModel.ts`                    | Batch 28 (Devin #75)                         |
| ⬜  | Sign-in storage: revocation markers never removed; the removal journal                                 | `platform-web/storage/auth-session-store.ts`                     | Batch 29 (#76)                               |
| ⬜  | Message box and order buttons not greyed out while the other runs                                      | sell: Orders                                                     | Batch 29 (#76)                               |
| ⬜  | Two full scans of write intents left (`listingJobId`, `stockCheckpointId`)                             | `storage-dexie/local-product-write.ts`, `local-product-stock.ts` | Batch 30 (#77)                               |
| ⬜  | Three old tables still to drop at the next database version                                            | `storage-dexie/database.ts`                                      | Batch 30 (#77)                               |
| ⬜  | Unscoped local profile search can show a row rewritten older                                           | `storage-dexie/profile-repository.ts`                            | Batch 30 (Devin re-review #77)               |
| ⬜  | Seller's own invoice and profile edit refuse after a version-1 rewrite                                 | `storage-dexie/profile-repository.ts`                            | Batch 30 (Devin re-review #77)               |
| ⬜  | No tests cover shopper trust (the move is byte-identical)                                              | `protocol/identity/shopper-trust-*.ts`                           | Batch 31 (#78)                               |
| ⬜  | Timing-flaky tests: `merchant-saved-invoice-query`, `private-inbox-pending-list`                       | `packages/core/tests/`                                           | Batch 31 (#78)                               |
| ⬜  | A wallet's NIP-47 code not in capitals shows no code on "unclear" (kept in `lastError`)                | `protocol/checkout/payment-rails.ts`                             | Batch 32 (#84)                               |
| ⬜  | Only the device that made an invoice can resend it (the order history has no saved bytes)              | sell: Orders                                                     | Batch 32 (#84)                               |
| ⬜  | Seller's checks count fixed per-listing shipping as unpriced; they should read the seller's fixed rate | `protocol/orders/order-price-binding.ts`                         | Config C1 (#92); owner 2026-12-02            |
| ⬜  | Published `dist` uses extensionless imports: it needs a bundler or Bun, not plain Node ESM             | `packages/core` (npm package)                                    | Packaging (#97)                              |

### Decisions for the owner

|     | Item                                                                                         | Where                                  | Logged in            |
| --- | -------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------- |
| ⬜  | A refused authority claim at restore still retires the remote pairing                        | `platform-web/signers/auth-connect.ts` | Batch 29 (Devin #76) |
| ⬜  | Closed orders hide a pending stock change; should they offer stock retries?                  | `protocol/catalog/product-stock.ts`    | Batch 29 (Devin #76) |
| ⬜  | The `LICENSE` legal-text exception now names `conduit/common/src/legal/versions/`; review it | `LICENSE`                              | Config C4 (#91)      |

### Completed

|     | Item                                                                                                                                                                                                                                                                                                                                                                                                                                              | Where                                                             | Fixed in                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------- |
| ✅  | Inbox list to private addresses; fiat decimals; cart-to-order matching; price binding; stock at checkout; unknown proof state; shipping counted as paid; no-price and visibility tags; buyer secret checked against the invoice; Conduit identity in the template (3); old `conduit` database deleted on load                                                                                                                                     | checkout, orders, catalog, template                               | Triage 1-12, 2026-11-23/24    |
| ✅  | Same-name copies merged (2 rounds); dead-code lists; automatic check matches pay-now invoices; local port pairing; cancel releases stock; manual confirmation publishes stock; `merchantAcceptanceBinding` in protocol; boundary test example; five removed functions (dashboard stats, Orders table reads, `legacy/`, direct-message store, auth revision); two seller-screen leftovers                                                          | core, sell Orders                                                 | Before the batches            |
| ✅  | Mock "Payment sent" timeline; "Sending receipt" stuck; silent Send order stops (#28); test type-check and template checks in CI (#31); Share button hint (run-findings-2); first zap "not reachable"; unclear payments with no way to pay; connected wallet for merchant invoices; automatic confirmation with coinos; report from unclear; confirm on shipped-without-paid; tip recipient and empty curated list; outside-wallet pay-now covered | shop and sell order screens, CI                                   | Runs 2026-11-24/25, #28, #31  |
| ✅  | Retry acceptance always shown; "Waiting for merchant" after confirmation; provider invoice wording; notices flashing after payment; "Loading profile" forever; "Open orders" card; signer time-limit message; receipt retry after confirmation; relative buyer profile link                                                                                                                                                                       | shop and sell order screens                                       | Batch 1                       |
| ✅  | Retry acceptance outside the lock; swallowed listing publish (T7); notice on the next order; generic invoice errors (T3); unread query refreshes; raw NWC disconnects; 2-3 wallet requests; "Used for spending"                                                                                                                                                                                                                                   | sell Orders, NWC wallets                                          | Batch 2                       |
| ✅  | Payment-check pass stopping; `findCandidate` order id; exact invoice compare; bad cart line hiding the cart; checkout-link spec tags; seller NWC raw error; https hint; dev servers on the LAN; "updates may be missing" after a send                                                                                                                                                                                                             | payment checks, cart, dev servers                                 | Batch 3                       |
| ✅  | Notice up until Retry; seller first-read hold; purchase removal after a failed cart write; `installCheckoutIntentPurchase` result                                                                                                                                                                                                                                                                                                                 | inbox notice, cart storage                                        | Batch 4                       |
| ✅  | Order summary units and USD; checkout stuck after relay acceptance; delivery claim owner, claim release, unacknowledged replay; relay accepting after 60 s; second consume after navigation                                                                                                                                                                                                                                                       | order summary, checkout, private delivery                         | Batch 5                       |
| ✅  | `VITE_LIGHTNING_NETWORK` validated; "Awaiting invoice" count; listing delivery lock; repair key compare; pay-now failure draft                                                                                                                                                                                                                                                                                                                    | config, sell Orders, listing delivery                             | Batch 6                       |
| ✅  | Stock delivery fallbacks; deletion non-ACK after lost lease; retry with no relay; `deleteRecords` transaction; outbox `ConstraintError`                                                                                                                                                                                                                                                                                                           | delivery stores, inbox store, outbox                              | Batch 7                       |
| ✅  | Tombstone JSON compare; revision check outside Dexie; empty author list; observers before commit; unchanged rows rewritten; session-change error                                                                                                                                                                                                                                                                                                  | storage-dexie                                                     | Batch 8                       |
| ✅  | Shipping settings "retained"; best-effort follow-list save; account-network row error; typed no-targets error; recent window range row                                                                                                                                                                                                                                                                                                            | storage, inbox ranges                                             | Batch 9                       |
| ✅  | Listing job dropping relay pairs; relays outside the plan; unverifiable inbox rows; mutation repository transaction; paid confirmation mode error; redistribution error                                                                                                                                                                                                                                                                           | delivery records, inbox, network repositories                     | Batch 10                      |
| ✅  | Listing retry backoff; acceptance reads; two checks that never fired                                                                                                                                                                                                                                                                                                                                                                              | listing delivery, acceptance                                      | Batch 11                      |
| ✅  | Deletion job lease; shipping outbox reads; profile search past 5,000; tombstone reads; seller lookup rows                                                                                                                                                                                                                                                                                                                                         | outboxes, profile search                                          | Batch 12                      |
| ✅  | `waitForZapReceipt` deadline; status display copy; saved-update error reasons; duplicate helpers merged; unused zap parameters; unreachable return; redundant guard; `getMerchantOrderDeliveryRecipients`; cut-off comment; `Skeleton.tsx`; relay map in production                                                                                                                                                                               | engine helpers, zap receipt                                       | Batch 13                      |
| ✅  | Address kept after a session change; second `?intent=zap`; quote stale with time; recovery lookup per cart change; duplicate zap-out drop and test; dead checkout bits; follow-list clock; relay filters and authority readers merged; identical status branch; unread test overrides; `useCheckoutSession` under 500 lines                                                                                                                       | shop checkout, network helpers                                    | Batch 14                      |
| ✅  | Guest key for a signed-in shopper; order-first draft kept; recovery write emptying a secret; `merchant_wallet` test; `getOrderLifecycleRow`; catalog source default; unset test override; media relay filter                                                                                                                                                                                                                                      | checkout, order lifecycle                                         | Batch 15                      |
| ✅  | Recovery marker order; dead rate-evidence branch; two tabs signing an inbox list; stale inbox comments; build without core `dist`; `smoke:nip42`                                                                                                                                                                                                                                                                                                  | checkout, inbox setup, build                                      | Batch 16                      |
| ✅  | Recovery consumes its own purchase; identical purchase consumed; per-tab Network lock; double database read; `dedupeUrls`; storage keys on an empty database (checked)                                                                                                                                                                                                                                                                            | Orders recovery, Network lock                                     | Batch 17                      |
| ✅  | Staged inbox list never sent; pay-now-only "zap out" text and wording match; checkout link import tests; `validateCheckoutDetails` copy                                                                                                                                                                                                                                                                                                           | inbox setup, checkout text                                        | Batch 18                      |
| ✅  | Orders hooks tests; checkout focus ids; one failure helper; core reads no environment; workbench checked                                                                                                                                                                                                                                                                                                                                          | Orders hooks, checkout, core config                               | Batch 19                      |
| ✅  | Pending relay list resent; saved-invoice query key; `isCurrentSelectedOrder`; type imports out of `protocol/`; three hooks under 500 lines                                                                                                                                                                                                                                                                                                        | relay list, sell invoice panel, hooks                             | Batch 20                      |
| ✅  | `InboxDeclarationStatus` in protocol; `pay-now.ts` under 500 lines; last stale inbox comment; protocol caches (checked)                                                                                                                                                                                                                                                                                                                           | pay now, protocol                                                 | Batch 21                      |
| ✅  | Report step easy to miss; seller confirmation before an invoice; notice Retry re-opens messages; why a connected wallet can't pay                                                                                                                                                                                                                                                                                                                 | shop payment panel, sell Orders, inbox                            | Batch 22                      |
| ✅  | `conduit:build`; wallet rewarm balance; stale blocking balance; cart duplicates; line's own listing; bought quantities once; other tab's claim in memory; failed-load removal; deleted product accepted; late zap receipt; saved order recheck; staged lists to all relays; invalid ciphertext; receipt header; delivery claim; blocked-relay message; empty authors; workbench relay map; `smoke:nip42` port; mock run; seller rules; wording    | cart, checkout, wallets, inbox, acceptance                        | Batch 23 (Devin review)       |
| ✅  | Order accepted below the signed listing price; invoice pre-filled from the buyer's quote                                                                                                                                                                                                                                                                                                                                                          | acceptance, sell Orders                                           | Batch 24 (Devin #59)          |
| ✅  | Auto-confirmed pay-now order skipped the price check and stock; automatic and manual confirmation of one order at once                                                                                                                                                                                                                                                                                                                            | automatic payment check, sell Orders                              | Batch 25                      |
| ✅  | Conduit overlays updated with the templates, checked in CI; `postcss` and `source-map-js` overrides raised                                                                                                                                                                                                                                                                                                                                        | `conduit/*/package.json`, `scripts/conduit/`, root `package.json` | #71 (Devin on Dependabot PRs) |
| ✅  | Stale stored rate accepted a fiat order; 10% allowance rounded down; invoice suggestion hid a later blocker; wallet re-read lifted the pay-now block; order recovery removed unbought cart units                                                                                                                                                                                                                                                  | price binding, checkout, cart                                     | Batch 26 (#72, Devin #60/#61) |
| ✅  | Two different NIP-09 deletion rules and the `env` quote and missing-rate messages (gone with the anonymous checkout's `authorizeAnonZapCheckout`, deleted in `3fc860ef`; details under the core split); template order notification with no seller-app link (owner's ruling 2026-11-24: `sellerAppUrl` empty by default, pairing explained in both `AGENTS.md`; details under the 2026-11-24 payment run)                                         | anonymous checkout, template                                      | Rechecked 2026-12-01          |
| ✅  | Payment service's direct storage calls; shipping policy form ids; price preference hook storage; conversation `textQuery` and thread `limit`; publishing comment; restructure map note; `db` out of `internal.ts`; four wallet functions renamed; one settled-stock rule; checkout hook lint lines; two unused root exports; display copies (decision)                                                                                            | payment service, protocol, root API, checkout hooks               | Batch 27 (#74)                |
| ✅  | Home page error on an empty shop; renamed listing caught at checkout; referral subdomains; old saved referrals (`tldts`); one Lightning address in both flows; checkout steps named; inbox lookup from checkout open (owner's ruling, 9 s kept); evidence-wait and fresh-profile pinned tests                                                                                                                                                     | shop home, checkout, referrals                                    | Batch 28 (#75)                |
| ✅  | Mock mode sends a pasted invoice as pasted; buyer's own proof evidence line; older paid message told apart; sign-in write read back and key order; messages and stock updates take the order lock; pending stock line shown (T8)                                                                                                                                                                                                                  | sell Orders, payment evidence, sign-in                            | Batch 29 (#76, merged by #82) |
| ✅  | First schema bump (decision); profile cache pruning (decision); `listPendingIds` reads index keys only (decision)                                                                                                                                                                                                                                                                                                                                 | `storage-dexie/database.ts`, profile cache, shipping outbox       | Batch 30 (#77, merged by #82) |
| ✅  | Shopper-trust pure helpers moved to protocol                                                                                                                                                                                                                                                                                                                                                                                                      | `protocol/identity/`                                              | Batch 31 (#78, merged by #82) |
| ✅  | `Bun audit`: `cross-spawn` pinned to 7.1.0 (#79), raised to 7.1.1 for GHSA-w3gc-668g-rf8f (2026-12-09); `minimatch` pinned to 11.0.9, GHSA-cf2h-pxjq-68xw (#81), raised to 11.0.10 for GHSA-3924-r96c-gp9w (2026-12-09)                                                                                                                                                                                                                           | root `package.json` `overrides`                                   | #79, #81                      |
| ✅  | `example.com` image refused (reserved domain, by design); old wallet-confirmation checkpoints (dev profiles from before 2026-11-23); Orders hang (not seen in the local-relay order runs of #74-#78)                                                                                                                                                                                                                                              | sell product form, payment automation, sell Orders                | Owner's ruling 2026-12-01     |
| ✅  | Decided, keep: `accepted`/`paymentConfirmed` after cancel (D6); buyer's secret does not mark the seller side paid (D2); identical purchase blocked while a pay-now order is pending (D7); last Network settings save wins (D14); database state as a page attribute, no new export (#77, option (a))                                                                                                                                              | order summary, checkout, Network settings, `ui`                   | Owner decisions 2026-12-02    |
| ✅  | No second invoice while one sent can still be paid (D1); a saved paid update sent as saved (D4); no price quote in either order flow (D5); the wallet's code on "unclear" (D3, display part); mock-mode invoice test sets the network (Devin #82)                                                                                                                                                                                                 | sell Orders, checkout, NWC wallets, tests                         | Batch 32 (#84)                |
| ✅  | Discard an unsent order (D8); set-aside cart notice (D9); empty shop names the sellers file, `npub` keys (D10); neutral tip wording (D11); tips without sign-in in the guide (D12); renamed item at the stock limit (Devin #75)                                                                                                                                                                                                                   | shop Orders, cart, products, tips, `AGENTS.md`                    | Batch 33 (#88)                |
| ✅  | Lockfiles for new projects (D15); no Conduit project names in the deployment profiles (D16); pruning margin with over 500 protected profiles (Devin #82); inbox age from the relay observation (Devin #75); signer prompt after the profile read (Devin #75)                                                                                                                                                                                      | `scripts/templates/`, `deploy/`, profile cache, checkout          | Batch 34 (#89)                |
| ✅  | Lightning address published as typed (the invoice fetch still lowercases it, LUD-16: owner decision D)                                                                                                                                                                                                                                                                                                                                            | `react/useWalletAddress.ts`                                       | Money-path batch 36 (#86)     |
| ✅  | Order shipping from the seller's signed shipping policy, never the buyer's figure (fixed-rate and coordinated shipping are confirmed by hand for 0.1.0: owner, 2026-12-02)                                                                                                                                                                                                                                                                        | `protocol/orders/order-price-binding.ts`                          | Config C1 (#92)               |
| ✅  | `@types/bun` pinned to 1.3.5, the version CI runs                                                                                                                                                                                                                                                                                                                                                                                                 | root `package.json`                                               | #93                           |
| ✅  | Conduit's source, bug-report and security links name `core-commerce` (its contributor list still credits `conduit-mono`); `CheckoutPaymentProgress` and the `checkoutLoadingLines` brand setting deleted (owner, 2026-12-03)                                                                                                                                                                                                                      | `conduit/`, `packages/ui`, `SECURITY.md`                          | Owner answers (#99)           |

## Status review (2026-11-26)

Every open bullet below was checked against the code after the inversion
(templates are the source; paths below say `templates/` where the bullets
say `apps/`). Summary, so the sections can be read as history:

- Fixed since logged (in addition to bullets marked Fixed): the merchant's
  automatic check now matches pay-now invoices from the buyer's proof; local
  builds pair ports 3000/3001 and mock mode never links to live apps;
  checkout authorization rejects a stock change (a title-only change still
  passes); wallet messages use `app.name`; the merged copies listed under
  "Copies left apart" and the dead-code lists; cancel releases stock (T2);
  manual confirmation publishes stock (T4).
- Fixed 2026-11-26 (known-issues-2): "Retry acceptance publication"
  outside the order action lock; a listing publish failure during
  acceptance swallowed (T7); the accepted-inventory notice on the next
  order; every invoice error shown as the generic message (T3); refreshes of
  query keys nothing reads; NWC relay disconnects shown raw and the wallet
  stuck "Unavailable"; 2-3 wallet requests per visit; "Used for spending at
  checkout".
- Gone (the code is removed): `bindCartItemsToFreshProductPricing`, the
  buyer Orders screen's direct table reads, `fetchDashboardStatsFromCacheOnly`,
  `legacy/`, `storeCachedDirectMessages`, `bumpAuthRevision`; shipping no
  longer counts as paid.
- Duplicates folded into the triage list or the run sections: the coinos
  payment secret, real-wallet proof verification, `app.name` in static
  titles, the other refactor's notes.
- Decisions for the owner:
  1. `canMerchantIssueOrderInvoice` ignores `invoiceSent`, so a second
     invoice can go out (for example from another device). Options: (a)
     separate "can create" from "show the invoice panel" and block a new
     invoice while the last sent one is unexpired (recommended); (b) block
     once any was sent; (c) leave it.
  2. An NWC "empty wallet" error code the app does not recognise shows the
     payment as unclear. Recommended: capture coinos's code in the next paid
     run and treat it as a refusal if it is one; meanwhile show the wallet's
     code on the unclear state. Matching on the word "insufficient" risks a
     second payment while one is in flight.
  3. A buyer's payment secret making the merchant side paid (logged under
     the payment evidence change).
  4. The display copies blocked by the root name list.
- Fixed 2026-11-26 (known-issues-3): one failed paid-update publish
  stopping a whole `verifyMerchantPaymentCandidates` pass; `findCandidate`
  not checking the order id; `hasAcceptedInvoiceInEncryptedHistory`
  comparing exactly; one malformed cart line hiding the cart (now set aside
  and kept; nothing tells the user yet); checkout-link spec tags always
  reading "changed"; the seller app's raw NWC relay error; the image URL
  https hint only after typing; dev servers bound to the LAN; "Some recent
  order updates may be missing" staying up after every send (the app's own
  queued copy waited for the next 30 s read).
- Fixed 2026-11-26 (known-issues-4): one failed background inbox read
  keeping the notice up until Retry; no first-read hold on the seller Orders
  page; after a failed cart write a purchase removing lines only in memory
  (now removed from the stored cart by batch identity once storage works);
  `installCheckoutIntentPurchase` returning "unchanged" after writing. The
  two seller Lightning-address normalisers were already one rule
  (`9825d471`; the shop's `normalizeMerchantLnurlAddress` is an identical
  copy).
- Fixed 2026-11-26 (known-issues-5): the order summary mixing sats and
  msats and defaulting to USD; a cart failure after relay acceptance leaving
  checkout stuck (the recovery marker and Continue payment were already the
  right end state); private delivery records without a claim-owner check,
  the claim released by a first leg, and an unacknowledged replay replacing
  a saved acknowledged outcome; a relay accepting after the 60 s limit (the
  buyer's own copy and companion notice now start in that tab; not if the
  tab closed first).
- Fixed 2026-11-26 (known-issues-6): `VITE_LIGHTNING_NETWORK` not
  validated (a typo now stops start-up; it used to select a mode where
  nothing could be paid); the "Awaiting invoice" count including cancelled
  and completed orders; listing delivery releasing its lock while other
  relay pairs still ran; staged repair comparing the merchant key exactly;
  pay now's accepted-order failure branch keeping the shipping draft.
- Not a bug: `refund_requested` counts only from the merchant because
  `status_update` is the merchant's state change; a buyer refund request
  would be a new feature (the buyer copy "Refund requested / Awaiting
  merchant response" reads oddly for a merchant-set status).
- Fixed 2026-11-26 (known-issues-7): separate in-memory stock delivery
  fallbacks; deletion delivery dropping a non-ACK outcome after a lost
  lease; an order delivery retry with no usable relay taking the lease;
  `CommerceInboxStore.deleteRecords` outside a transaction; the outbox
  insert race surfacing a raw `ConstraintError`.
- Fixed 2026-11-26 (known-issues-8): the shipping tombstone write comparing
  rows as JSON text; the current-revision check only in Dexie's claim; an
  empty author list returning every cached row; observers notified before
  the write commits; unchanged order relay rows rewritten, and the
  session-change error at delivery start.
- Fixed 2026-11-26 (known-issues-9): `fetchMerchantShippingSettings`
  reporting a deleted row as retained; the best-effort follow-list save
  failing on its first read; an account-network row throwing inside the live
  subscription; the untyped no-publish-targets error; a complete recent
  inbox window writing no range row (seeded as partial; writing
  `source_eose` instead would count a recent read as history proof, an
  owner decision).
- Fixed 2026-11-26 (known-issues-10): a delivered listing job dropping its
  other relay pairs (now retried; backoff in batch 11); private delivery
  records keeping relays outside the plan; the inbox cut-over readback and
  the merge disagreeing on unverifiable rows (absent everywhere now); the
  account-network mutation repository reading outside its transaction; the
  paid confirmation delivery-mode error (accurate now; a different mode is
  not legitimate for one order); the inbox redistribution plain Error.
- Fixed 2026-11-26 (known-issues-11): no backoff or cap for a delivered
  listing's missed relay pairs (30 s doubling to 30 min, settled after 10
  attempts); `acceptMerchantOrder` reading rows three times and tombstones
  per item; two checks that could never fire.
- Fixed 2026-11-26 (known-issues-12): a deletion job with no allowed relay
  staying due and taking a lease each pass; the shipping outbox reading
  frontier rows twice and loading the whole table for pending ids; local
  profile search stopping at 5,000 profiles; tombstone reads verifying
  shipping rows; the seller lookup loading whole rows.
- Fixed before it was logged (checked 2026-11-30; `6a85f8cf`, called on load in both templates' `main.tsx`): decision for the owner (security, new): the old `conduit` IndexedDB
  database is never deleted and still holds wallet credentials. Deleting it
  after a successful migration (or on sign-out) is recommended.
- Decided by the owner 2026-12-01, done in batch 30 (#77): a `version(2)`
  schema bump to index write intents by shipping event id (the first schema
  bump; old tabs were expected to get a VersionError until reload, but they
  do not: Dexie 4 reopens the upgraded database in a tab still on version-1
  code, which keeps working; see "After batches 27-31"); whether and how to
  prune the profile cache; `listPendingIds` still reads every outbox row (no
  index marks a finished job).
- Fixed 2026-11-26 (known-issues-13): `waitForZapReceipt` overrunning its
  timeout (every read and pause now ends at the deadline); `getOrderStatusDisplay`
  returning the shared entry; a refused saved paid update reported as
  "binding changed" whatever the reason (each reason is named now); duplicate
  pubkey normalisers, timestamp assertions, signed-event comparisons, clones
  and tombstone selectors (merged; the two different `uniqueStrings` renamed
  `uniqueTrimmedStrings` and `sortedUniqueStrings`); `buildDefaultZapContent`'s
  unused parameters; an unreachable return; a redundant tags guard;
  `getMerchantOrderDeliveryRecipients` (no caller, removed); the cut-off
  comment; `Skeleton.tsx` formatting; the relay map printed in production
  builds (dev only now).
- Decision for the owner (new): a saved paid update is refused, and never
  sent, when the seller app's client or NIP-89 tag settings changed between
  staging and the retry ("has different tags from this update"). Options:
  re-stage it with the current tags, or keep refusing (the guard is kept).
- Fixed 2026-11-26 (known-issues-14): pay now keeping the buyer's address
  in session storage after a session change (cleared once the order is on a
  relay; pinned T1 updated); a second `?intent=zap` ignored; a quote never
  going stale with time (a boundary at the rate's expiry; an open checkout
  now refreshes the rate about every 5 minutes); the saved-order recovery
  lookup on every cart change; the signer-lost zap out drop and the
  evidence-checking test written twice; `CheckoutMode`'s `"checkout"`,
  `guestZapMode` and orphan comments; `preserveStrongestOwnFollowList`'s
  time stamp; the identical relay transport filters and owner relay list
  reads (merged); an identical status branch; five unread test overrides.
  Already fixed: the second consume after a rejected navigation (batch 5).
- Fixed 2026-11-26 (known-issues-15): pay now sending as a guest when a
  signed-in account's signer was not ready (a guest key only for a guest
  checkout now; the signer message otherwise, nothing sent); order first
  keeping the shipping draft after an accepted-then-failed publish or a
  session change; a receipt-only or unchecked recovery write emptying a
  recorded payment secret (kept, with its value, for the same invoice); a
  test for "a wallet confirmation must carry merchant_wallet";
  `getOrderLifecycleRow` (folded); the catalog source default (required
  now); the unset `followListTestOverrides`; the media copy of the relay
  transport filter (merged). Gone: `fetchDashboardStatsFromCacheOnly`.
  Already fixed: order first testing `checkoutEvidenceIsChecking` twice.
- Decision for the owner (new): one builder for the order message and the
  saved record. Pay now sends the buyer's `pricingQuote` in the order
  message; order first does not. No Conduit seller screen reads it; another
  seller app could. Options: send it in both, or in neither. Coordinated
  shipping stays out of the message either way (a 0 could read as free).
- Fixed 2026-11-26 (known-issues-16): order first consuming the cart
  before clearing the recovery marker (the marker is cleared once the
  purchase is consumed; pinned T7 updated); the dead rate-evidence branch,
  `showReviewedRate` and `isCurrent` (removed); two tabs each signing an inbox
  list at checkout (a Web Lock per account; one signature); two stale inbox
  comments; an app build silently bundling core's source when
  `packages/core/dist` is missing (the build now stops with one line; the
  Cloudflare build must build core first, as `build:production` does);
  `smoke:nip42` (mock mode against its own local test relay; passes).
- Decision for the owner (new): tips from signed-out visitors ignore
  `checkout.guest.enabled` (a plain LNURL invoice, nothing collected or
  saved). Options: (a) leave it and say so in the config doc (recommended);
  (b) "Sign in to leave a tip" when guest checkout is off; (c) a separate
  `tips.guest.enabled`.
- Fixed 2026-11-26 (known-issues-17): Orders' `finishAcceptedOrderRecovery`
  putting the recovery back after the purchase was consumed (pinned T4
  updated); Orders consuming an identical purchase added again (the order
  now saves the captured cart batches and Orders consumes exactly those;
  older markers keep the content match); the per-tab Network mutation lock
  (a Web Lock per account shared with the inbox setup; a Network settings
  review that waited while another tab staged is refused before signing with
  the existing "evidence changed" error); `recoverMerchantInventoryProduct`
  reading its database twice; `dedupeUrls` (merged into `uniqueRelayUrls`).
  Checked, no change needed: every browser-storage key that refers to
  database rows behaves when the database is empty.
- Decisions for the owner (new): a stale Network settings review made after
  another tab finished (not overlapping) still replaces the newer lists, as
  before; refusing it would need a new rule comparing the review's own
  starting point. Checkout still blocks an identical purchase re-added while
  a pay-now marker is pending ("continue from Orders"); binding that block
  to the saved batches would treat it as a new purchase.
- Fixed 2026-11-26 (known-issues-18): a staged inbox list never delivered
  (the setup reported ready from local storage; it now sends the exact
  stored bytes again, never a new signature, within the old lookup's 9 s, and
  leaves the list pending on timeout). With the app's real storage the setup
  did not sign twice; that half of the entry was only true in a test
  harness. The pay-now-only "zap out" text and the exact-wording sentence
  removal (messages carry their reason and fallback; one renderer; the
  action is named from the target); the checkout link import's missing test
  (5 cases); `validateCheckoutDetails` copied by the live field check.
- Fixed 2026-11-26 (known-issues-19): the Orders hooks wiring had no
  tests (first-read hold, updates after mount, the hand-off subscription,
  the 5 s acceptance re-read; no bug found); the checkout focus ids
  hard-coded in core (the screen owns them now); the near-copy failure
  branches of order first and pay now (one helper); core reading the
  environment directly (build info, fixed rates and the local key sign-in
  setting now come through `configureConduitApp`); the component kit's
  workbench outside the checks (type-checked by the ui package's typecheck
  and build).
- Fixed 2026-11-26 (known-issues-20): a pending relay list (kind 10002)
  retried only from Network settings (the next inbox setup run sends the
  exact stored bytes after answering its caller, within the same 9 s, and
  Network settings is refreshed); the saved-invoice query re-read on every
  inbox refresh (keyed on the order and its invoice messages now; a timer at
  the saved invoice's expiry refreshes the panel, and Retry refuses an
  expired saved invoice before sending, which a mock invoice used to pass);
  `MerchantOrderScope.isCurrentSelectedOrder`; type-only imports leaving
  `protocol/` (none left); `useBuyerOrderDetail`, `useCheckoutOffer` and
  `useMerchantOrder` over 500 lines.
- Fixed 2026-11-26 (known-issues-21): `InboxDeclarationStatus`
  type-imported by engine from `react/` (now in `protocol/messaging`);
  `pay-now.ts` over 500 lines (495; three helpers in `pay-now-steps.ts`,
  not pure: they set checkout state, and the fresh terms read can start the
  private inbox setup, so a signer may be asked; corrected in batch 23); the
  last stale comment saying Network settings is the only place that delivers
  the inbox list. Checked, no change: the module-level caches under
  `protocol/` (relay URL normalisation, verified signatures, read provenance,
  and verified BOLT11 signatures, 4,096 entries, added in batch 23) are
  bounded and cannot change a result.
- Next to fix: `crypto.randomUUID()` in `protocol/shipping/shipping-policy-form.ts`;
  browser storage and module state in `react/useShopperPricePreference.ts`;
  the payment service calling storage directly; `ConversationListQuery.textQuery`
  never applied; pinned tests for two pay-now guards no scenario covers
  (evidence still checking; the fresh profile read that finds no Lightning
  address). The initial "profile not confirmed" guard is covered (known
  issues 18 case in `checkout-session.scenario.test.ts`; batch 23).
- Decision for the owner (new): when a saved order's relays can no longer be
  used (the seller moved inbox relays), Retry now says nothing was sent, but
  gives no next step (contact the seller, order again, or wait).
- Decision for the owner (new): a stuck paired-deletion stage can never be
  repaired (refused by design in `local-product-write.ts`). Options: retire
  both halves only when a newer delivered revision covers every deleted
  coordinate (safe, rarely applies); send the deletion alone (may delete
  coordinates another device re-listed); drop both (products stay live while
  the seller app hides them); keep refusing and add a manual path in the UI.
- Decision for the owner (new): `accepted` and `paymentConfirmed` in the
  order summary stay true after a cancellation, as the status rules intend
  (recommended: keep; making them false hides a refund owed and changes the
  buyer's actions).
- Decision for the owner (new): tell the shopper when a cart line could not
  be read and was set aside?
- Fixed 2026-11-30 (known-issues-22, from the paid run below): the buyer's
  "Report payment to merchant" step was easy to miss under large payment
  buttons (now step 2 of the panel, a filled warning-colour button with a
  "Not done yet" badge; the payment options are one compact row); the seller
  could not confirm payment on an accepted order before sending an invoice
  (now "Confirm payment received" beside the invoice form); the orders and
  messages notices' Retry did not re-open a message the signer had failed to
  open, and nothing retried it after a reload (the notice's Retry now
  re-opens; the inbox retries signer-unavailable failures once on start and
  when the tab is shown, never a decline); a connected wallet that cannot pay
  (0 balance, budget, no `pay_invoice`) hid pay now together with its
  explanation (now shown under the payment selector with a switch to the
  manual invoice).
- Decided (checked 2026-12-01; owner's ruling in this bullet and in
  `decisions-log.md`, 2026-11-30: logged, not built now; moved to the Open
  table): decision for the owner (new, 2026-11-30): refunds. Cancelling a paid order
  returns nothing (the cancel dialog says so) and nothing tells the buyer a
  refund is due. Owner: log it, do not build it now. A refund would need a
  seller wallet that can pay (the seller app only creates and looks up
  invoices), a "refunded" order status (only `refund_requested` exists) shown
  in the buyer's order view, and a destination: the signed-in buyer's
  Lightning address (`lud16`) or an invoice the buyer sends; a guest's refund
  stays manual.
- Update to decision 2 above (the NWC empty-wallet code), 2026-11-30: a
  wallet that reports its balance (coinos does) is never asked to pay an
  order it cannot cover; checkout withholds pay now first. The unclear
  payment can only happen with a wallet that does not report its balance, or
  whose balance drops between the check and the payment. Lower priority.
- Fixed 2026-11-30 (known-issues-23, from Devin's review of PRs #30-#57):
  Conduit's apps had no build command (`bun run conduit:build` writes them
  into `apps/` and builds them, after `build:packages`; not in CI); a wallet
  whose relay came back read no balance, so checkout had none to compare;
  checkout reused a low balance another route read under 30 s ago, even
  after a top-up (it reads it again while the balance or budget blocks pay
  now); a hidden duplicate cart line came back after the line it repeated was
  removed or bought (set aside on write, in `setAside`); a quantity edit saved
  an unreadable row's signed listing (or none) on the line sharing its id; a
  purchase from the in-memory cart took whole batches out of the stored cart
  (now the bought quantities, once, recorded in `appliedRemovals`); finishing
  another tab's purchase in a memory cart removed this tab's line with the
  same ids and left the bought one stored; a failed first load never retried
  a waiting removal; a deletion stored while acceptance checked an order was
  missed (the stock transaction compares the merchant's deletion evidence);
  a zap receipt sent before the deadline was dropped when its relay had not
  sent EOSE (checked as it arrives); a stale "no saved order" let a second
  order go out (both flows look again before capturing the purchase); a
  silent first relay used up the staged inbox list's and relay list's whole
  wait (all relays at once); invalid ciphertext was retried on every start
  and tab show (`invalid_envelope`); the header said "Merchant confirmed"
  over an incomplete receipt the resend action still offered when the
  merchant had only accepted; a delivery retry adopted a claim another tab
  took; Retry said "try later" when every saved relay left was blocked; an
  empty author list returned in-memory deletions; the workbench lost its
  relay map; `smoke:nip42` ignored `NIP42_SMOKE_PORT`; the README's mock run
  used configured relays, not the local one; the seller guide's rules did not
  name "Confirm payment received"; three wording fixes in this file.
- Logged (known-issues-23, Devin): CI runs Bun 1.3.5 while the README and
  `@types/bun` say 1.4 (a CI change for the owner; update 2026-12-01: the
  README was aligned to 1.3.5 in #69, "Bun 1.3.5 or later (the version CI
  uses)", not merged yet; `@types/bun` still says 1.4; checked 2026-12-01:
  #69 is merged, root `package.json:88` still asks for `@types/bun`
  `^1.4.5`); a mistyped
  `VITE_LIGHTNING_NETWORK` passes `template:check` and stops the app at load;
  a delivered listing whose only due relay lacks a shipping ACK is picked
  again every pass without a send; a deletion job with no allowed relay
  (hidden since batch 12) also gets no local tombstone repair; two seller
  tabs can both send a due listing pair (the claim rechecks status, not
  backoff or cap; identical bytes); the shipping draft is cleared after an
  accepted order without checking it is the submitted shopper's, and kept
  when the relay accepts after the 60 s limit; an old account's Network
  refetch aborts the new account's reconciliation before checking the
  account (check first); `merchant-invoice.ts` (695) and its suite (687)
  grow past the 500-line ratchet, and batch 23 grew other large files too;
  the inbox setup's 9 s excludes the lock wait and the hook's refetches
  (open row "Checkout waits up to about 9 s"); a saved wallet whose
  registration refresh dropped `pay_invoice` no longer resolves, so checkout
  shows only "The previously selected wallet is unavailable", not why. Test
  gaps: checkout with the
  real cart's failed-write fallback; an outcome write in the any-change
  mutation test; the memory deletion outbox skipping unchanged writes; the
  quote auto-refresh; a fresh tab finding a staged declaration no relay
  serves; the checkout link hook's live wiring; a successful Orders hand-off
  hiding Finish.
- Decisions for the owner (new, known-issues-23, Devin): generated projects
  install without a lockfile, so a dependency release can change whether
  `template:check` passes (options: write a lockfile from the workspace's,
  pin exact versions, or keep ranges); the Pages profiles publish the
  template builds to Conduit's projects, whose curated list is empty
  (options: point Conduit's Pages at `bun run conduit:build` output, or keep
  the templates). The stale Network review decision also covers a review made
  during another tab's delivery (both reads see the staged ids).
- Fixed 2026-11-30 (known-issues-24, ported from #59 by Devin; security,
  medium): a buyer could quote a 500,000-sat product at 1 sat, and
  acceptance reserved the stock and pre-filled the seller's invoice with the
  buyer's subtotal. Acceptance now refuses an order whose total is less than
  its lines plus shipping, or a line quoting less than the signed listing
  price (a fiat line needs the seller's exchange rate, and its sats quote may
  trail the rate by 10%). The invoice amount is filled in only for an order
  bound that way, once per selected order and never over the seller's edit;
  otherwise the form says why. "Confirm payment" on an order it would accept
  warns when the price is below the listing or could not be checked, and
  only then accepts at the buyer's price ("Accept buyer's price and
  confirm"); a mismatch the buyer's price cannot fix (for example a changed
  listing currency) blocks it. Accept order has no override. The pinned
  acceptance case "does not compare the order's price with the listing" now
  records the refusal. Checked, no change: the acceptance retry replays the
  saved acceptance before any price check, and confirming payment on an
  accepted order (batch 22) runs none. Accept order now refuses a fiat order
  while no exchange rate is loaded, or once the rate has moved more than 10%
  against the buyer's quote; it used to accept it. Logged under "From the
  seller orders screen": the buyer's shipping cost, the 100-product lookup,
  the prefill after a price rise, a stale payment blocker.
- Fixed 2026-11-30 (known-issues-25; security, the owner's option (b)):
  the seller's automatic payment check confirmed a pay-now order paid
  without accepting it, so a 10-sat quote for a 500,000-sat listing was
  marked paid with no price check and no stock set aside. Before publishing
  paid for an order not yet accepted, the check now accepts it through the
  acceptance Confirm payment uses: the price check at the seller's current
  rate (never the buyer's price), stock set aside once, the accepted listing
  published, no `accepted` message; then paid. An order acceptance refuses
  (price below the listing, no rate for a fiat line, not enough stock, a
  deleted product, anything) gets no paid message and stays for the seller,
  whose Confirm payment shows batch 24's warning or blocker; the Wallets
  page says "A settled payment was left for you to confirm in Orders:" and
  the reason. The refusal is remembered and the order is not looked up again
  until the seller's rate changes (it loads, or its 4-minute refresh), the
  order is accepted, or the seller presses Retry payment checks. Orders
  already accepted are confirmed paid alone, as before. The Orders screen
  and the check no longer work on one order at once in a tab: the screen's
  actions on an order the check holds are refused ("The automatic payment
  check is confirming this order. Try again in a moment."), the check skips
  an order the seller is acting on or acted on since it read the order, and
  neither publishes paid again once one did ("This order's payment is
  already confirmed."); before, both could publish paid for one order. In a
  hidden tab the accepted listing's signature waits for the tab to be shown
  (as everywhere), and paid waits with it, as in Confirm payment. Scenario
  cases T5b. Logged under "From the seller orders screen": two tabs, and
  two acceptance publications at once. Correction (2026-12-01): in the app
  as it is, the automatic check only looks up invoices the seller's app
  created from its receiving wallet (`loadMerchantInvoiceReceivingAuthority`
  requires a saved invoice with source `wallet`), and the seller can create
  one only for an accepted order (`canMerchantIssueOrderInvoice`). A pay-now
  invoice fetched from the seller's Lightning address is never confirmed
  automatically. So the 10-sat case was reached only in tests that stub the
  wallet lookup; the accept-first step is a safeguard for that path, and the
  per-order guard is what applies to real orders today.

## Triage (2026-11-23)

**Update 2026-11-24:** items 1 to 9 are fixed at the owner's ruling (see
`decisions-log.md`); items 10 to 12 are fixed for the template (`b4b5857f`,
the apps keep Conduit by the owner's ruling). Item 1 was real but
not reached by the apps' sends; item 9's end-to-end test found that the
merchant side accepted any value as a payment secret, now checked against
the invoice. The pinned behaviours "cancel keeps stock reserved", "manual
confirmation reserves stock without publishing" and "the cart can be
consumed twice after a pay-now error" are fixed too.

The sections after this one keep every item as it was logged. This section
sorts them. "Before launch" means before a shop built from the template takes
real payments; it is a recommendation, not an owner decision.

Fix before launch: money, stock, safety:

1. A recipient's inbox list can make the sender connect to a private network
   address (from the other refactor's notes; unchecked here). Inbox lists are
   now created automatically, so check this first.
2. Fiat decimal places come from the browser, so a price can differ 100-fold
   between browsers (other refactor's notes; unchecked here).
3. Cart-to-saved-order matching can miss, allowing a second order (other
   refactor's notes; unchecked here).
4. `bindCartItemsToFreshProductPricing`, the guard that binds cart prices to
   the freshly fetched signed product, has no caller. Check whether checkout
   binds prices some other way.
5. `authorizeCurrentCheckoutItems` returns `ok` when a listing's stock
   changed.
6. The payment-proof evidence check counts an unknown verification state as
   evidence.
7. `isMerchantOrderPaid` treats any shipping update or a shipped or delivered
   status as paid. This is the "tightening paid" item the owner deferred.
8. A listing with no price tag displays as 10 USD but sorts as 1 sat; a
   listing with an unknown visibility tag is public (other refactor's notes).
9. Verification of a buyer's payment secret has never run with a wallet that
   returns one, and mock mode has no buyer payment path. A real-payment run is
   needed before launch either way.

Fix before launch: the template carries Conduit's identity:

10. The anonymous checkout hard-codes `https://shop.conduit.market/` and the
    `conduit-market` client tag.
11. The order notification links to `sell.conduit.market`; wallet messages say
    "Market is using …"; payments are tagged with the app id `market`.
12. `app.name` does not reach the static `index.html` titles, the logo, the
    legal and About pages, or about 40 messages inside core.

Fix later: everything else in the sections below. The display ones the
owner's users will notice first (all fixed 2026-11-25, see below):
"Retry acceptance publication" always shown, "Waiting for merchant" after
confirmation, the mock-mode "Payment sent" timeline, "Loading profile"
forever without a profile, and the empty "Open orders" card on the seller
dashboard.

Resolved since they were logged:

- The old `conduit` database is now deleted on first load (`6a85f8cf`).
- The two Lightning address normalisers, the two `ShippingConfig` types, the
  two exported `uniqueRelayUrls`, the three `getSessionStorage` copies, the six
  `uniqueStrings` copies and the app's unused `inferMerchantOrigin` were merged
  or deleted (`f485041c`, `189ffe0b`, `9825d471`).

Not a bug:

- "A recovery write for a receipt-only payment attempt sets the evidence to
  empty": the same write replaces the stored invoice and payment secret, so
  the evidence field still describes the record it sits on.
- The order-run step that prints "STEP FAILED: isChecked timeout" (m4) looks
  for a checkbox in a closed dialog; the publish succeeds. A tooling issue.

## From the order and payment runs

- Mock mode has no buyer payment path: the fake invoice is rejected by the
  buyer app.
- Fixed (checked 2026-11-30; status review 2026-11-26; `merchant-payment-verification.ts:85`): the merchant's automatic payment confirmation cannot match a pay-now
  invoice. It only looks up invoices the merchant app created itself. The
  Wallets page then says "The wallet could not check pending invoices"
  although the wallet was never asked.
- At least one wallet provider (coinos, over NWC) returns an internal ID in
  place of the payment secret, so a buyer's proof can never be verified with
  it.
- Verification of a buyer's payment proof is untested with a real wallet. The
  two-account payment run proved that money moved, but not that a proof can
  be verified, because coinos returned an internal ID instead of a payment
  secret. It still needs a run with a wallet that returns one.
- The buyer is not told when their receipt carried no verifiable proof.
- Fixed 2026-11-25 (known-issues-1): "Retry acceptance publication" is always shown on an accepted order
  (now only while the acceptance message or a stock revision is undelivered).
- Fixed 2026-11-25 (known-issues-1): the buyer's order header says "Waiting for merchant" after the
  merchant has confirmed.
- Fixed 2026-11-25 (known-issues-1): pay-now says "Merchant returned a Lightning invoice" when the
  Lightning address provider did.
- Fixed 2026-11-25 (known-issues-1): "Some recent order updates may be missing" and "Finish order
  recovery" flash right after a successful payment (hidden during the first
  inbox read and the checkout hand-off, per tab; another tab still shows
  them during the hand-off).
- Fixed (checked 2026-11-30; ports 3000/3001 paired, `app-links.ts:29`; mock mode never links to live apps, `ee851b96`): the order notification links to `sell.conduit.market` from a local build.
- The Lightning address is published lowercased.
- Fixed (checked 2026-11-30, known-issues-3): the product form only says an image URL must be https once one is typed.
- Fixed (checked 2026-11-30, known-issues-2): the buyer app sends 2 to 3 wallet requests on each visit to cart, checkout
  or orders.
- Fixed (checked 2026-11-30, known-issues-2): the merchant wallet card says "Used for spending at checkout".
- Fixed 2026-11-25 (known-issues-1): the merchant header shows "Loading profile" indefinitely when no
  profile exists (it now shows the short npub, which then appears twice in
  the header).
- Fixed (checked 2026-11-30, known-issues-3): the market dev server binds to the LAN by default.
- One load of the merchant Orders page hung past 30 seconds; not reproduced.

## From the order run after the core split (2026-11-23)

- Fixed 2026-11-25 (#28): in mock mode, after the merchant confirms payment
  by hand, the buyer's order progress said "Payment sent: Payment of 4,300
  sats was sent over Lightning" and showed "Sending receipt to merchant" as
  in progress, although the buyer never paid.
- On an isolated local relay the buyer app's home page, with its default
  "Following + Conduit" perspective, shows "Products couldn't be loaded. Retry
  to check again." The merchant storefront and product pages load.
- In mock mode the merchant can only send the fake invoice through the "Paste
  BOLT11 manually" source unless a Lightning address or wallet is set up; the
  pasted text is ignored and a fake invoice is sent.
- A product image URL on `example.com` is refused as not a public network
  destination.

## From the app logic move (2026-11-23)

Noticed while moving the apps' logic into core. None is fixed; none was
caused by the move.

Money and stock paths:

- Gone (checked 2026-11-30; `f279b5e3`, `3fc860ef`): `bindCartItemsToFreshProductPricing` has no caller. Its comment describes
  it as the guard that binds cart prices to the freshly fetched signed
  product. Four related functions for authorized anonymous zap pricing are
  also uncalled.
- Fixed in part (checked 2026-11-30; a stock shortfall is refused since `f279b5e3`; a title-only change still passes): `authorizeCurrentCheckoutItems` returns `ok` when only a listing's stock or
  title changed, because the cart fingerprint leaves them out. The
  restructure map says it refuses on a stock difference.
- Fixed in part (checked 2026-11-30, known-issues-4 and -23): once a cart write fails, or four attempts in a row lose to another tab,
  that tab keeps its cart in memory until reload. A purchase completed after
  that removed the bought lines only in memory; the stored cart kept them.
  Fixed: the bought quantities leave the stored cart too. Still open: other
  edits stay in memory until reload (Open table).
- Fixed (checked 2026-11-30; one rule since `9825d471`): on the seller side two helpers normalise a Lightning address differently:
  payment verification trims and lowercases, invoicing also validates. The
  address status can say "match" for an address that invoicing then rejects.
- Fixed (checked 2026-11-30, known-issues-3): in `verifyMerchantPaymentCandidates`, an error while publishing one
  confirmation aborts the loop; later matches are not confirmed in that pass.
- Fixed (checked 2026-11-30, known-issues-3): `findCandidate` takes the first buyer order message without checking its
  order id against the conversation.
- Fixed (checked 2026-11-30, known-issues-3): `hasAcceptedInvoiceInEncryptedHistory` compares invoices exactly, where
  other comparisons trim and lowercase.
- For a staged product write paired with a deletion, the repair can never
  succeed: the storage function it calls always throws "Paired product
  deletion needs manual reconciliation".
- Fixed (checked 2026-11-30, known-issues-6): the staged write repair compares the merchant key exactly, while the
  storage function it calls trims and lowercases it.
- Fixed (checked 2026-11-30, known-issues-7): each pending stock delivery store has its own in-memory fallback, so the
  publish and repair paths do not share one with the Orders screen when
  browser storage is unavailable.
- The payment service calls storage directly, not through its dependencies
  object, in five places (`runOrderPrivateFallback` when storage is
  unavailable, `resendOrderProof`, `submitExternalPaymentProof`,
  `deliverReceiptLinkedProof`, `prepareMerchantInvoicePaymentAction`), so
  tests cannot replace storage there.
- Fixed (checked 2026-11-30, known-issues-4): `installCheckoutIntentPurchase` returns "unchanged" after it refreshed the
  line snapshots and raised the revision.
- A checkout referral source must be the registrable domain itself;
  `shop.example.com` is rejected and clears the binding.

Structure left behind by the move:

- Fixed (checked 2026-11-30; merged, `f485041c`, `189ffe0b`): core holds two `ShippingConfig` types with different shapes, and two
  exported `uniqueRelayUrls` functions with different behaviour (one
  normalises, one only removes duplicates).
- Fixed (checked 2026-11-30; triage 11, `b4b5857f`; messages use `app.name`; `market` and `merchant` stay as internal role ids): app identity is written into core: the wallet readiness messages say
  "Market is using …", payments are tagged with the app id `market`, and
  product drafts with `merchant`.
- Fixed (checked 2026-11-30, known-issues-21): two engine files import a type from `react/` (`InboxDeclarationStatus`).
- `protocol/shipping/shipping-policy-form.ts` calls `crypto.randomUUID()`
  for draft row ids, and some storage key strings are declared in
  `protocol/` files beside the rules that use them.
- `react/useShopperPricePreference.ts` holds browser-storage code and
  module-level state.
- Fixed in part (checked 2026-11-30; `getSessionStorage` merged; `getConversationPreview` is held under decision 4): `getSessionStorage` exists with the same text in three storage files;
  `getConversationPreview` exists twice in `protocol/orders` with slightly
  different output.
- Gone (checked 2026-11-30): the buyer's Orders screen reads two database tables directly.
- Gone (checked 2026-11-30; the app copy left with `apps/`): the seller app keeps an unused copy of `inferMerchantOrigin`.
- Fixed in part (checked 2026-11-30; no test header names an app path now; the publishing header is still in `order-publish-rules.ts`): a few comments travelled with the declaration below them and now sit in
  the wrong file (the publishing workflow's header is at the top of
  `protocol/orders/order-publish-rules.ts`). Header comments in five
  characterization tests still name the old app paths.
- Fixed in part (checked 2026-12-01; `money-path-findings.md` gives the current paths in its checklist and "now" notes): `docs/architecture/restructure-map.md`, its JSON and
  `money-path-findings.md` name files by their old app paths.

Dead code (exported, used nowhere; each was already unused before the move):

- Gone (checked 2026-11-30; deleted or no longer exported, `3fc860ef`): buyer: `getCartHudCheckoutCapability`, `requiresCheckoutOrderRecovery`,
  `createGuestOrderSigningIdentity`, `readCheckoutShippingInitialization`,
  `initializeCartRepository`, `createCheckoutReferralSessionFence`,
  `settlePendingProgressiveRefreshes`, `fetchBuyerConversations`,
  `fetchCachedBuyerConversations` (their file is imported by nothing),
  `computeOrderTimelineStatuses`, `formatWalletMsatsAsSats`.
- Gone (checked 2026-11-30; deleted or no longer exported, `3fc860ef`): seller: `getMerchantOrderRequiresShipping`, `deliverSignedProductEvent`,
  `deliverSignedProductEventBundle`, `publishCanonicalProductEvents`,
  `signAndPublishProductListing`, `prepareProductPublicationListings`,
  `checkpointSignedOrderStockDelivery`, the three `resume…Deliveries`
  functions, `publishMerchantInventoryProduct`, `saveProductDraft`,
  `clearProductDraft`, `getProductPriceInputStep`,
  `assertPublishableProductShippingCost`.

Small:

- Fixed (checked 2026-11-30, known-issues-13): `buildDefaultZapContent` ignores two of its parameters.
- Fixed (checked 2026-11-30, known-issues-14): `deriveOrderHeaderStatus` and `getMerchantConversationStatusDisplay` each
  end with two identical branches.
- Fixed (checked 2026-11-30, known-issues-13): a comment in `runOrderPaymentInternal` is cut off mid-sentence.
- Fixed (checked 2026-11-30, known-issues-13): `packages/ui/src/components/Skeleton.tsx` is not formatted.

## From the settings and export steps (2026-11-23)

- Fixed 2026-11-25 (known-issues-1): the seller dashboard's "Open orders" card is computed from
  `orderMessages`, a table nothing writes any more; on current data the count
  is 0.
- Gone (checked 2026-11-30): `fetchDashboardStatsFromCacheOnly` throws if a cached row's content is the
  JSON text `null`.
- Fixed (checked 2026-11-30, known-issues-15): `getOrderLifecycle` and `getOrderLifecycleRow` do the same thing; the buyer
  orders screen imports both.
- Fixed (checked 2026-11-30, known-issues-18): with `checkout.flows` set to pay now only, some text still mentions zap out
  where it no longer applies, and the sentences pointing to "send the order
  first" are removed by matching their exact wording, so a reworded message
  would keep its pointer.
- Fixed (checked 2026-11-30; triage 12, `b4b5857f`): `app.name` does not reach the static `index.html` titles, the logo image,
  the legal and About pages, or about 40 user-facing messages inside core.
- `checkout.guest.enabled` does not affect tips from signed-out visitors.
- Fixed (checked 2026-11-30, known-issues-15): a pure rule in `protocol/catalog` still defaults the catalog source to
  "following" when none is passed; every caller passes one.
- Fixed (checked 2026-11-30, known-issues-15): `payNow` creates a guest identity whenever there is no ready signer and
  relies on the screen to keep other signed-out-like states away from it.
- Fixed (checked 2026-11-30, known-issues-16): when `packages/core/dist` is missing, an app build falls back to core's
  source without saying so.
- Fixed (checked 2026-11-30, known-issues-19): the component kit's workbench is neither typechecked nor built by the
  checks, so a later cut of the export list could break it unnoticed.
- Gone in part (checked 2026-12-01): `src/db/index.ts` no longer exports
  `db` (`3fc860ef`); only `src/internal.ts:206` still does, for the test
  files that use it. (Original note: `db` was exported by both.)

## From the payment evidence change (2026-11-23)

- A buyer's valid payment secret does not make the merchant's side show the
  order as paid; only the merchant's wallet check or manual confirmation
  does. Letting a matching payment secret count on the merchant's side would
  also accept the order and consume stock, so it was left for a decision.
- Fixed 2026-11-25 (#28): in mock mode the buyer's timeline said "Payment
  sent … COMPLETE" and "Sending receipt to merchant: IN PROGRESS" although
  the buyer never paid, next to "Paid: confirmed by the merchant".
- Gone in part (checked 2026-11-30; shipping no longer counts as paid, `01dc7734`; the buyer's-proof case is still open): an order that is paid only because of a shipping update or a shipped or
  delivered status shows no evidence line; neither does one paid from the
  buyer's proof with no local record.
- The screens cannot tell an explicit merchant confirmation from an older
  paid message without the field.
- Fixed (checked 2026-11-30, known-issues-15): a recovery write for a receipt-only payment attempt sets the evidence to
  empty, which would replace a payment-secret value recorded earlier for the
  same order.
- A saved wallet-confirmation checkpoint from before this change no longer
  matches on replay and stops that automation run (development profiles on
  this branch only).
- Fixed (checked 2026-11-30, known-issues-15): the rule that a wallet confirmation must carry evidence
  "merchant_wallet" has no unit test of its own.

## From the automatic inbox work

- Fixed (checked 2026-11-30, known-issues-16): two tabs checking out at once can each sign an inbox list.
- Checkout now waits for the inbox lookup (cached 5 minutes when present;
  otherwise up to about 9 seconds).
- Fixed (checked 2026-11-30, known-issues-18 and -20): a pending inbox publication can only be retried from Network settings.
- Fixed (checked 2026-11-30, known-issues-16 and -21): two comments still say Network settings is the only place that publishes
  the inbox list.

## From the root splits

- Fixed (checked 2026-11-30, known-issues-16): `bun run smoke:nip42` fails, and failed before the restructure.
- Fixed (checked 2026-11-30, known-issues-6): `VITE_LIGHTNING_NETWORK` is not validated; an unknown value makes every
  invoice a network mismatch.
- Fixed (checked 2026-11-30, known-issues-13): the relay-map banner prints to the console in production builds.
- Fixed (checked 2026-11-30, known-issues-19): core still reads the environment directly in `build-info.ts`,
  `pricing/rates.ts` and `context/AuthContext.tsx`.
- Done (checked 2026-11-30; known-issues-21 found them bounded, no change): `protocol/` holds four module-level caches besides the verified-event table,
  against the blueprint's "one table" rule.
- Fixed (checked 2026-11-30, known-issues-20): nine type-only imports still point out of `protocol/`.

## From the storage step

Noticed while moving the database code; none was caused by the move unless it
says so.

- Fixed (checked 2026-11-30; deleted on first load, `6a85f8cf`): the old `conduit` database stays in any browser profile that ran an earlier
  build, including its wallet credentials, orders and messages. Nothing
  deletes it.
- Done (checked 2026-11-30; known-issues-17 checked them, no change needed): browser storage that pairs with database rows (for example the cart cut-over
  marker in localStorage) was not checked against the new, empty database.
- Fixed (checked 2026-11-30, known-issues-17): `recoverMerchantInventoryProduct` reads `input.db` twice instead of once; a
  caller that swapped the handle mid-call would see a difference. No caller
  does.
- Fixed in part (checked 2026-11-30, known-issues-12; pruning is held for the owner): local profile search scans the first 5,000 cached profiles in pubkey order,
  not the most recent, and the profile cache is never pruned; past 5,000 rows
  the rest are silently skipped.
- Fixed (checked 2026-11-30, known-issues-12): the seller lookup in profile search loads whole product rows only to collect
  their pubkeys.
- Fixed (checked 2026-11-30, known-issues-9): saving a follow list as "best effort" still fails when the first read of the
  stored row fails: the read happens before the try block, so the call rejects
  even when the write is not required.
- Fixed (checked 2026-11-30, known-issues-17): `dedupeUrls` (protocol/network/cached-relay-list.ts) duplicates
  `uniqueRelayUrls` (protocol/network/relay-url.ts).
- Gone (checked 2026-11-30; `legacy/` removed): `legacy/index.ts` exports `./follows` twice.
- Fixed (checked 2026-11-30, known-issues-9): a stored account-network row that fails normalisation throws inside the live
  subscription's handler; `onError` is not called and the error surfaces as an
  unhandled rejection.
- Fixed (checked 2026-11-30, known-issues-10): recording an inbox cut-over readback rethrows on an unverifiable stored row,
  while the batch merge and the relay-list reconcile treat such a row as
  absent and overwrite it.
- Fixed (checked 2026-11-30, known-issues-10): the account-network mutation repository reads its three tables before the
  transaction outside any transaction, and only rejects changed signed events;
  the owner and inbox repositories reject any change to the row.
- Fixed (checked 2026-11-30, known-issues-9): a stage with no publish targets throws a plain Error, not the typed
  `no_publish_targets` error.
- Fixed (checked 2026-11-30, known-issues-13): three pubkey normalisers, three timestamp assertions and three
  same-signed-event comparisons duplicate each other across the
  account-network files.
- Fixed (checked 2026-11-30, known-issues-8): the shipping tombstone write compares stored rows with re-verified rows by
  JSON text, so a stored row whose signed event has its properties in another
  order makes every later write for that id fail with "changed during read".
- Fixed (checked 2026-11-30, known-issues-8): storeCachedProducts notifies revision observers inside its transaction,
  before the write; when the write then fails, subscribers have been told of a
  revision that was not stored.
- Fixed (checked 2026-11-30, known-issues-9): fetchMerchantShippingSettings can report a stored event as retained after
  the row was deleted between its two reads.
- Fixed (checked 2026-11-30, known-issues-8): loading cached products or tombstones with an empty author list returns
  every row.
- Fixed (checked 2026-11-30, known-issues-12): product tombstone reads also load and verify shipping tombstone rows (same
  table) before discarding them.
- Fixed (checked 2026-11-30, known-issues-13): two `uniqueStrings` helpers with different behaviour (one sorts, one trims
  and drops empties) and two near-identical tombstone selectors now sit in
  protocol/shipping and protocol/catalog.
- Fixed (checked 2026-11-30, known-issues-5): recordPrivateDelivery does not check claim ownership: after another tab
  takes the claim mid-publish, the losing tab still writes the job and state
  into the row; only the release then fails, and that error hides the publish
  error.
- Fixed (checked 2026-11-30, known-issues-10): recordPrivateDelivery saves the publisher's delivery object unfiltered, so a
  relay outside the plan stays in the saved successful relays.
- Fixed (checked 2026-11-30, known-issues-5): an exact replay that gets no acknowledgement overwrites the leg's saved
  delivery with the empty outcome while the row stays accepted.
- Fixed (checked 2026-11-30, known-issues-5): a first leg that settles with no acknowledgement releases the claim for the
  whole job although later legs have not been attempted.
- Fixed (checked 2026-11-30, known-issues-10): a saved paid confirmation asked for again with another delivery mode throws
  "Saved paid confirmation binding changed" (delivery is checked on read but
  is not part of the intent hash).
- Fixed (checked 2026-11-30, known-issues-7): CommerceInboxStore.deleteRecords writes tombstones and then updates records
  one by one outside any transaction, and writes a tombstone for whatever
  author is passed.
- Fixed (checked 2026-11-30, known-issues-9): a complete recent window on a relay with no stored range writes no range
  row, so that relay is missing from the history ranges until a partial window
  or an older page.
- Fixed (checked 2026-11-30, known-issues-11): two checks can never fire: the "belongs to another account" check in
  retryPrivateDeliveries and the heartbeat's check of its own lost flag.
- Fixed (checked 2026-11-30, known-issues-6): listing delivery runs its relay pairs concurrently and rejects on the first
  failure while the other pairs keep running; they can still publish and write
  outcomes after the caller saw the error and the lock was released.
- Fixed (checked 2026-11-30, known-issues-7): deletion delivery: when the lease is lost mid-run a non-ACK outcome is
  dropped but the relay stays pending with the attempt counted, and the
  rejection backoff no longer applies.
- Fixed (checked 2026-11-30, known-issues-7): in the outbox insert race with a different plan the caller gets the raw
  Dexie ConstraintError, not the "already exists with a different immutable
  intent" error.
- Fixed (checked 2026-11-30, known-issues-10 and -11): a listing job becomes delivered once one relay has every event; its other
  pending pairs drop out of the pending list.
- Fixed (checked 2026-11-30, known-issues-8): the current-revision check lives only in the Dexie claimReplayAttempt; an
  injected repository without that method publishes with no local product
  revision check.
- Fixed in part (checked 2026-11-30, known-issues-12; `listPendingIds` still reads every row, held for the owner): the shipping outbox snapshot reads each frontier row twice and scans the
  whole write-intents table; listPendingIds loads the whole shipping outbox
  including finished jobs.
- Fixed (checked 2026-11-30, known-issues-13): clone and signed-event comparison helpers exist in near-identical copies
  across protocol/catalog, protocol/shipping and protocol/kernel.
- Fixed (checked 2026-11-30, known-issues-8): the order relay delivery repository's update writes the row back even when
  the updater returns it unchanged, so every refused begin or retry is a
  write.
- Fixed (checked 2026-11-30, known-issues-7): an order delivery retry that finds no admissible relay still takes the lease
  and increments the retry count although nothing was attempted.
- Fixed (checked 2026-11-30, known-issues-8): beginOrderRelayDeliveryAttempt reports "could not acquire its staged relay
  plan" when the real cause is the session changing inside the update.
- Fixed (checked 2026-11-30, known-issues-11): acceptMerchantOrder runs the same tombstone query once per order item and
  reads each product row three times, the first two outside any transaction.

## From the core split

Noticed while splitting the legacy files; none was caused by the move.

- Fixed (checked 2026-11-30; triage 6, `01dc7734`; `order-message.ts:288`): the payment-proof evidence check accepts any verification state other than
  `verification_failed` and `disputed`; the schema allows any non-empty
  string, so an unknown state counts as evidence. (The check being
  presence-only is already in the money-path findings.)
- Fixed (checked 2026-11-30, known-issues-13): the last return of `parseOrderMessageRumorEvent` is unreachable;
  `messageBase` sets the recipient to an empty string when there is no `p`
  tag.
- Fixed (checked 2026-11-30; triage 7, `01dc7734`; `order-status.ts:345`): `isMerchantOrderPaid` returns true for any shipping update or a shipped,
  complete or delivered status, with no payment confirmation observed.
- Fixed in part (checked 2026-11-30, known-issues-5: units and currency; `accepted` and `paymentConfirmed` are held for the owner): in the order summary, `accepted` and `paymentConfirmed` stay true after a
  later cancellation; `invoiceAmount` falls back across sats, msats and a raw
  amount, mixing units; currency defaults to USD when there is no order
  message.
- Fixed (checked 2026-11-30, known-issues-13): `getOrderStatusDisplay` returns the shared display table entry by reference.
- Fixed (checked 2026-11-30, known-issues-13): `decodeCommerceMessageRumor` guards `rumor.tags ?? []` one line after
  already reading `rumor.tags`.
- Eight functions in `engine/wallet/lightning-network.ts` share names with the
  pure ones in `protocol/checkout/lightning-invoice.ts` but have different
  signatures; the package root exports the config-bound ones.
- Fixed (checked 2026-11-30, known-issues-13): `waitForZapReceipt` can run about 3.5 seconds past its timeout, and a
  timeout of 0 still does one read.
- Gone (checked 2026-12-01; the anonymous checkout's rule was in
  `authorizeAnonZapCheckout`, deleted in `3fc860ef`; the catalog rule
  checkout reads through, `protocol/catalog/product-deletion.ts:214`, bounds
  only addresses by time and lowercases keys, as acceptance does,
  `engine/merchant/merchant-order-acceptance.ts:71`): two different NIP-09
  deletion rules: the anonymous checkout bounds both `e`
  and `a` tags by timestamp and compares the address exactly; order acceptance
  bounds only `a` tags and lowercases author and event id.
- Gone (checked 2026-12-01; the `env` quote and missing-rate messages were
  in `authorizeAnonZapCheckout`, deleted in `3fc860ef`; neither message is
  in the code now): fixed in part (checked 2026-11-30; triage 10, `b4b5857f`: the address and tag; the other two not re-checked): the anonymous checkout hard-codes `https://shop.conduit.market/` and the
  `conduit-market` client tag; a quote with source `env` is rejected as
  "stale"; a missing rate with fiat shipping surfaces as "requires
  merchant-coordinated shipping".
- Gone (checked 2026-11-30, known-issues-13): `getMerchantOrderDeliveryRecipients` has no production caller.
- Fixed (checked 2026-11-30, known-issues-13): `getPaidInvoiceConfirmationRumor` turns every validation failure into "Saved
  paid confirmation binding changed".
- Fixed (checked 2026-11-30; both in `protocol/orders`, `6de5598c`): `merchantAcceptanceBinding`, a pure hash helper, sits in a storage file
  (`merchant-acceptance-privacy.ts`) and keeps
  `matchesMerchantOrderAcceptance` and the acceptance bindings out of
  `protocol/`.
- About 600 lines of pure scoring, parsing and merge helpers stay inside
  `engine/merchant/shopper-trust.ts` (and smaller clusters in other engine
  files) because they are private to one workflow; moving them to `protocol/`
  means exporting them.
- Fixed (checked 2026-11-30, known-issues-14 and the 2026-11-24 merges): `applyShopperRelayTransportAuthority` and `applyShopperTrustRelayAuthority`
  have identical bodies; three owner-relay-authority readers are
  near-duplicates; three hex-pubkey normalisers behave differently (null,
  throw, case-insensitive).
- Fixed (checked 2026-11-30, known-issues-14): `preserveStrongestOwnFollowList` stamps `cachedAt` with `Date.now()`
  although a `now` parameter is in scope.
- Gone (checked 2026-11-30): `storeCachedDirectMessages` looks up the ambient signer at write time and
  returns silently when signed out, the hazard the order-message path avoids.
- Gone in part (checked 2026-12-01; `getDirectMessageConversationList` was
  deleted in `3fc860ef`; `textQuery` and `DirectMessageThreadQuery.limit`
  are still never applied, `engine/catalog/commerce.ts:3779-3838`, `:3844`):
  `ConversationListQuery.textQuery` exists and the capability says text search
  is supported, but no conversation read applies it;
  `getDirectMessageConversationList` ignores `limit` and `counterpartyPubkey`;
  `DirectMessageThreadQuery.limit` is never applied.
- Fixed (checked 2026-11-30, known-issues-14): three test-override fields in commerce are never read
  (`deleteCachedDirectMessages`, `persistProtectedInboxMessages`,
  `persistLegacyDirectMessages`).
- Fixed (checked 2026-11-30; merged 2026-11-24 and in known-issues-13): `uniqueStrings` exists as six identical private copies and `getTagValue` as
  two across the engine files.
- Fixed (checked 2026-11-30; no `legacy` example left): `tests/core-boundaries.test.ts` uses `legacy/commerce.ts` as its example of
  an unchecked path; the file no longer exists.
- Sign-in session storage: `writeAuthSession` and `bumpAuthRevision` do not
  read back and report success when a write is silently dropped;
  `revokeAuthSessionAuthority` reports `freshRevisionPersisted: false` and
  `authorityRevoked: true` with no marker written when the record is absent or
  replaced; `writePendingLocalKeyRemoval` stores a literal `null` and returns
  true for a session that does not re-parse; `clearPendingLocalKeyRemoval`
  returns true while `removalPending` stays on the auth record; revocation
  markers are never removed; `cleanupInvalidatedAuthSession` erases an
  unparsable stored record as if it were the expected session;
  `authSessionsEqual` is key-order sensitive.
- Gone (checked 2026-11-30; `bumpAuthRevision` removed, `markAuthSessionRevoked` no longer exported): `bumpAuthRevision` and `markAuthSessionRevoked` have no caller outside their
  own file.

## Reported by the other refactor's notes, not yet checked here

- Fixed (checked 2026-11-30; triage 8): a listing with an unknown or duplicated visibility tag is treated as public.
- Fixed (checked 2026-11-30; triage 8): a listing with no price tag displays as 10 USD but sorts as 1 sat.
- A cart storage failure leaves the tab in memory-only mode until reload.
- Fixed (checked 2026-11-30, known-issues-3; telling the shopper is held for the owner): one refused cart line hides the whole cart.
- Fixed (checked 2026-11-30; triage 2): fiat decimal places come from the browser, so some currencies can differ
  100-fold between browsers.
- Fixed (checked 2026-11-30; triage 3): cart-to-saved-order matching can miss, allowing a second order.
- Fixed (checked 2026-11-30; triage 1): a recipient's inbox list can make the sender connect to a private network
  address. Check this first, since inbox lists are now created automatically.

## Copies left apart (2026-11-23)

Same-name copies that behave differently where it can matter. None was
merged; each needs a ruling. The recommendation is in brackets.

- Merged or renamed on 2026-11-24 at the owner's ruling, as recommended:
  `parseGetInfoResult` (the buyer session keeps the wallet's `lud16`),
  `getTagValue` (the anonymous zap checkout skips a tag with no value),
  `hasProfileContent` (the engine cleans picture and banner first),
  `PRODUCT_ADDRESS_PATTERN` (`[\s\S]+`), `NATURAL_COLLATOR` (`"en"`),
  `HEX_64` (one strict constant in `protocol/kernel/hex.ts`; product deletion
  still accepts uppercase by lowercasing first) and `normalizePubkey` (four
  copies became `normalizeHexPubkey`; the three that throw became
  `requireShopperPubkey`, `requireSignerPubkey` and `requireAccountPubkey`;
  the one that only lowercases became `lowercasePubkey`). No existing test
  covered these behaviour changes.
- Left apart on purpose, with different jobs: `isApprovedPersistedRelayTarget`
  (listing and deletion jobs admit different relays), `createLookupEvidence`,
  `normalizeAccountRelayUrl`, the media-server `normalizeRetainedRelayUrls`,
  and `normalizeRelayOutcomes` (merging would make inbox errors name the
  owner relay list).
- Display copies blocked by the root name list: `formatSats` (the seller's
  chart rounds), `titleCase`, `getConversationPreview` (a test pins the
  wording), `withTimeout`, `sameSignedEvent`.

## From the seller orders screen (2026-11-24)

Logged while moving the seller Orders screen into `engine/merchant/fulfilment`
and the four `useMerchantOrder*` hooks. Each is unchanged by the move unless
its bullet says otherwise. "Pinned" means a case in
`tests/merchant-order-fulfilment.scenario.test.ts` asserts today's behaviour,
so a fix has to change that case.

- Fixed (checked 2026-11-30, known-issues-2): after a status, invoice, payment, reopen, shipping or message action, the
  Orders screen and the payment automation provider refresh the
  `merchant-order-messages` and `merchant-order-messages-live` queries. No
  query uses those keys, so the refreshes do nothing.
- Fixed (checked 2026-11-30; `2b82362e`): cancelling or declining an accepted order does not release the stock
  reserved at acceptance. No code path releases it. Pinned (T2).
- Fixed (checked 2026-11-30; `c59304c6`): confirming payment by hand on an order that is not yet accepted (offered
  once the buyer reports payment) reserves the stock but neither republishes
  the listing nor sends `accepted`; the listing waits for "Retry acceptance
  publication". The notice still says "Signing and delivery may still be
  pending" although neither is scheduled. Pinned (T4).
- Fixed in part (checked 2026-11-30, known-issues-2; messages and manual stock updates still run outside the lock): "Retry acceptance publication" runs outside the order action lock, does not
  count as a pending action and is not reset when the signer changes, so it
  can run beside an accept. Messages and manual stock updates also run outside
  the lock.
- Fixed (checked 2026-11-30, known-issues-2): the accepted-inventory notice (for example "Accepted inventory updates
  published.") is not cleared when another order is selected, so it shows on
  the next accepted order.
- Fixed (checked 2026-11-30, known-issues-2): a failed listing publish during acceptance is swallowed by core, so
  "Accepted locally. Inventory publication needs retry." only appears after a
  signer session change. Pinned (T7).
- The filter that drops already-settled pending stock deliveries exists three
  times: `getUnsettledStockDeliveries`, which the per-order reset now calls,
  and two inline copies in the settle and recover steps of
  `stock-settlement.ts`.
- Fixed (checked 2026-11-30, known-issues-2): every invoice error, including "not eligible" and "no reply inbox", is shown
  as the invoice source's generic message. Pinned (T3).
- The screen built two throwaway stock stores on every render. Gone with the
  move: the hooks build the three stores once per mount with
  `createMerchantFulfilmentStores`.
- Fixed (checked 2026-11-30, known-issues-20): the saved-invoice query key holds a token per conversation object, and the
  inbox hands over new objects on every refresh, so each refresh reads the
  saved invoice status again.
- The acceptance publication file was the only user of the
  `@conduit/core/protocol/kernel/verified-event` subpath, and with the screen
  the only user of 14 root names. Gone with the move: the file is in core, and
  the subpath and the 14 names left the package's public surface.
- Fixed in part (checked 2026-11-30, known-issues-1: the retry button; `canMerchantIssueOrderInvoice` is decision 1): known before: "Retry acceptance publication" is shown whenever accepted
  inventory is saved, and `canMerchantIssueOrderInvoice` ignores
  `invoiceSent`.
- Moving the two app files into core needed one more root name than the
  design counted, `resumeAcceptedOrderPublication`, because the screen still
  called the acceptance wrapper. That name left the root again in this step.
- A `refund_requested` status counts only when the merchant signs it; a
  buyer-signed one is ignored. The scenario publishes it as the merchant.
- While a stock delivery is pending, its line is hidden from the stock
  adjustments (the pending adjustment counts as applied), not just disabled.
  The session key hides it as well, so two locks do one job. Pinned (T8).
- Without the shared order action lock, an accept and a cancel of the same
  order at once hung under the in-memory test database instead of failing.
  This was seen only in tests, but it shows the lock is what keeps those
  writes apart.
- Fixed (checked 2026-11-30, known-issues-20): `protocol/catalog/product-delivery-notice.ts` type-imports two delivery
  result types from engine. Moving those types into protocol would remove two
  tolerated boundary lines.
- Fixed (checked 2026-11-30, known-issues-20): `MerchantOrderScope.isCurrentSelectedOrder` is never read by the engine; the
  hooks call the function directly.
- Logged (known-issues-24, from #59): the order's `shippingCostSats` is the
  buyer's own figure. A buyer can send 0 (or none), and both the acceptance's
  total check and the invoice prefill accept it. Fixing it needs a
  seller-side read of the shipping option the order chose.
- Logged (known-issues-24): the invoice amount is left blank ("not loaded")
  for an order whose products fall outside the 100 products the Orders
  screen looks up for its orders (`ORDER_SEARCH_PRODUCT_CAP` in
  `useMerchantOrders.ts`); Confirm payment on such an order, not yet
  accepted, offers "Accept buyer's price and confirm".
- Logged (known-issues-24): after the seller raises a listing's price, an
  accepted order's invoice amount is left blank ("does not match your
  listing"): the saved acceptance keeps the order's sats quote, not the
  listing price it was accepted against. Fiat and sats listings alike.
- Logged (known-issues-24): the order products query is kept for 5 minutes
  and can lag a listing edit, so `paymentPriceBlocker` (and the invoice
  form's note) may be stale until Orders is refreshed; the blocker says to
  refresh.
- Fixed (known-issues-25; was open from known-issues-24; security, found
  while porting #59, older than it): a pay-now order whose payment proof
  matches an invoice for its own total is confirmed paid automatically
  (`findCandidate` in `merchant-payment-verification.ts`) without going
  through acceptance, so no price check runs and no stock is set aside. A
  temporary scenario case showed a 100-sat quote for a 500,000-sat listing
  confirmed paid. Options: (a) automatic confirmation skips orders not yet
  accepted, leaving them to "Confirm payment", which checks the price; (b)
  automatic confirmation accepts the order first, with the price check, and
  leaves it for the seller when the check fails. The owner chose (b): the
  check accepts with `acceptMerchantOrderForWalletPayment`, the acceptance
  Confirm payment runs (`acceptMerchantOrderOnDevice`), then publishes paid;
  a refusal is left for the seller (T5b). Correction (2026-12-01): not
  reachable in the app today, since the check only looks up invoices the
  seller created after accepting (see the status review's batch 25 bullet).
- Logged (known-issues-25): the guard that keeps the automatic check and
  the Orders screen off one order at once, and stops a second paid message,
  is per tab (`merchant-order-action.ts`). Two seller tabs (two checks, or a
  check in one and Confirm payment in the other) can still both publish
  paid for one order, as before; acceptance and stock stay single across
  tabs (the stock Web Lock and the replay by order id).
- Logged (known-issues-25): two acceptance publications at once, for
  different orders (the check accepting one while the seller accepts or
  cancels another, or two tabs), both resume every pending listing
  revision of the seller, so the signer can be asked twice for the same
  revision. The first signature saved is kept and the other dropped
  (`saveSignedPublication`); the same signed bytes can be sent twice.

## From the checkout screen (2026-11-24)

Logged while moving the buyer checkout screen into
`engine/shop/checkout-session` and the `useCheckout*` hooks. Each is
unchanged by the move unless its bullet says otherwise. "Pinned" means a
case in `tests/checkout-session.scenario.test.ts` asserts today's behaviour,
so a fix has to change that case.

- Fixed (checked 2026-11-30, known-issues-16): `assertCheckoutItemsAvailable` is never given its `rateEvidenceRefresh`
  argument, so its rate refresh branch and the rate update it would show
  (`showReviewedRate` in the checkout scope) never run.
  `resolveCheckoutOrderAttempt`'s `isCurrent` argument is never passed by
  checkout either.
- Order first and pay now each build the order message and the saved order
  record, and the two copies differ: order first leaves `pricingQuote` out
  of both; with shipping coordinated with the merchant, order first sends no
  shipping cost in the message but saves 0 in the record; both start the
  message as kind 16 and then set it to the order kind. T1 to T3 pin what
  each flow sends in their cases, not these differences.
- Fixed (checked 2026-11-30, known-issues-15 and -18): `validateCheckoutDetails` repeats the screen's live field check
  (`liveShippingErrors`, now in `useCheckoutOffer`), and order first tests
  `checkoutEvidenceIsChecking` twice, once inside the submit check and once
  after it.
- Fixed (checked 2026-11-30, known-issues-5 and -19): the two failure branches of order first and pay now are near copies. After
  a relay accepted the order, pay now's failure branch consumes the cart and
  opens Orders but neither clears the recovery marker nor starts payment
  (Orders "continue checkout" does both); order first clears it. When the
  failure is a buyer session change, pay now consumes nothing, pays nothing
  and releases the lock. Pinned for the session change (T1).
- Fixed (checked 2026-11-30, known-issues-5): if the awaited navigation to Orders rejects after a successful pay now,
  the failure branch consumes the same cart claim a second time. Harmless
  unless that purchase grew in between.
- Fixed (checked 2026-11-30, known-issues-14): order first clears the saved delivery details before its session check,
  pay now after it, so a session change in pay now leaves the buyer's
  address in session storage until it expires. Pinned for pay now (T1).
- Order first records the Lightning address the screen rendered; pay now
  reads the merchant's profile again and records that one. Pinned (T1, T2).
- Fixed (checked 2026-11-30, known-issues-14): `autoZapStartedRef` is never reset, so a second `?intent=zap` on the same
  mounted checkout is ignored and stays in the URL.
- Fixed (checked 2026-11-30, known-issues-14): the saved-order recovery lookup runs again on every cart change
  (`cart.mutationSequence` is in its scope); a signed-in buyer with nothing
  in the registries has every saved order scanned each time.
- Fixed (checked 2026-11-30, known-issues-19): focus on the first invalid field uses hard-coded input ids, which now sit
  in core (`useCheckoutActions`). A screen that renames an input loses the
  focus silently; the template's `AGENTS.md` says to keep the ids.
- Fixed (checked 2026-11-30, known-issues-14): `pricingPreview` keeps the `Date.now()` of its memo, so a quote turns
  stale only when the items or the rate change, not with time.
- Fixed (checked 2026-11-30, known-issues-14): dropping an armed zap out when the signer is lost is written twice, in
  `useCheckoutSession` and in the zap out gate in `useCheckoutActions`, with
  the same message.
- Fixed in part (checked 2026-11-30, known-issues-14; the `"shipping"` and `"payment"` steps still render the same): dead or stale bits: `CheckoutMode`'s `"checkout"` member, the
  `guestZapMode` constant, orphan doc comments (one above
  `CHECKOUT_PRICE_REFRESH_RETRY_MS`, now in `useCheckoutOffer.ts`, describes
  something else), and the `"shipping"` and `"payment"` steps, which render
  the same.
- `engine/shop/checkout-session.ts` and the folder the plan named for the
  workflow had the same name. Handled when the move started: the file is
  `checkout-session/shipping-draft.ts`.
- The template's README "Known limits" still said the orders screen held
  its logic, and the plan's screens section said "not done". Both updated
  with this move.
- Fixed (checked 2026-11-30; known-issues-15, `f279b5e3`, known-issues-18): pay now creates a guest identity whenever there is no ready signer, so a
  signed-in account whose signer is disconnected can send as a guest.
  `authorizeCurrentCheckoutItems` returns `ok` when only the stock changed.
  `bindCartItemsToFreshProductPricing` has no caller. With pay now as the
  only flow, some text still says "zap out". (Known before.)
- Fixed (checked 2026-11-30, known-issues-16): order first consumes the cart before it clears the recovery marker. If the
  buyer session changes between the two checks in
  `resolveCheckoutOrderAttempt`, the marker is put back and the attempt kept
  although the cart is already consumed. Pinned (T7).
- The order message checkout builds had no test. T1 to T3 now pin it.
- The three hooks each take one unbroken stretch of the old component, so
  `useCheckoutOffer` (8 places) and `useCheckoutActions` (3) call state
  setters and refs that `useCheckoutSession` declares. The hooks lint rule
  treats those as stable only in the hook that declares them, so those deps
  arrays carry a disable line; the arrays are the screen's. Moving a state
  next to the effects that set it would remove some of the lines; the
  setters the session's owner reset also calls would keep theirs.
- Fixed (checked 2026-11-30; known-issues-14 and -20; every file named is under 500 lines): `useCheckoutSession.ts` (560 lines) and `useCheckoutOffer.ts` (538) are
  over the 500-line limit for new files and need the owner's override, as
  `useMerchantOrder.ts` (529) and `pay-now.ts` (651) did. Splitting them
  further would break the stretches that keep the effect order.
- Fixed (checked 2026-11-30, known-issues-18): the checkout link import (`useCheckoutIntentImport`, now in core) still
  has no test.
- The root names from the readiness hook and the stock messages that the
  move into core added had never been exported from `./internal`. Five left
  the root in this move, so the whole group (nine names) is now exported
  from `./internal`.
- The package root still exports `ConduitBrowserLocation` and
  `inferConduitAppOrigin`, which no app, `ui` or template file imports. They
  were unused before the checkout work and were left.

## From the real-payment run (2026-11-24)

Run with the owner's coinos wallets on a controlled relay (Vite mock mode for
relay isolation, `VITE_LIGHTNING_NETWORK=mainnet`), 21-sat orders. Pay now,
retry after a failure, merchant invoice, resend invoice, cancel and reopen,
shipping and completion all worked with real money. Found:

- Fixed in part (checked 2026-11-30; relay disconnects in known-issues-2; the payment secret and the empty-wallet code are still open): NWC provider compatibility (coinos, 2026-11; recheck with the new coinos
  version and other providers): no payment secret after `pay_invoice`; an
  unrecognised error code for an empty wallet (the payment shows unclear);
  `lookup_invoice` without a numeric amount (fixed); relay disconnects shown
  raw as "No Promise in Promise.any was resolved" with the wallet
  "Unavailable" until refreshed.
- Fixed from this run: the checkout's first zap failing as "not reachable";
  unclear payments with no way to pay; merchant invoices not payable with a
  connected wallet; cancel not releasing stock; manual confirmation not
  publishing stock; automatic confirmation never working with coinos.
- Fixed at the owner's ruling: the buyer can report a payment from the
  unclear state (refused once that invoice has expired, unlike the manual
  path); an order shipped by another client without "paid" offers
  "Confirm payment received".
- Fixed (checked 2026-11-30, known-issues-3): a simple listing with spec tags that enters the cart through a checkout
  link always reads "changed" at checkout (the import keeps the specs, the
  rebuild drops them); the product page path is fine.
- The market products page lists only curated and followed sellers (by
  design); the merchant's share link points at `shop.conduit.market`
  (the merchant app keeps Conduit's addresses by the owner's ruling).
- From the template rebrand (`b4b5857f`), open for the owner:
  - Fixed 2026-11-24: tips pay the store's own recipient (`tips.*`
    settings, off by default; the apps set Conduit's); the shop template
    ships an empty curated list, and an empty list now shows an empty
    catalog instead of loading forever (not yet clicked through in a
    browser).
  - The tip dialog and the seller app keep mission copy without the word
    "Conduit" ("Help us build a more open market.", "Support the
    project."); tips are off in the templates.
  - Duplicate (checked 2026-12-01; folded into the curated seller list
    decision under the 2026-11-25 run, which asks for an empty state saying
    where to add sellers; the text is still at
    `templates/shop/src/routes/products/index.tsx:724`): a new shop's empty
    catalog reads only "No product listings found yet."
  - Decided (checked 2026-12-01; owner's rulings of 2026-11-24 in
    `decisions-log.md`: `sellerAppUrl` empty by default and both `AGENTS.md`
    explain pairing; carried out in `19d2be24`, `templates/shop/AGENTS.md:109`,
    `templates/shop/shop.config.ts:27`): a template shop's order notification has no seller-app link (no
    `sellerAppUrl` by default), so Conduit's merchant app shows it as an
    ordinary message, not a machine notification. The order itself arrives
    as usual (order run in template mode).
  - Nostr wire names shared with seller apps (`conduit` protocol tag,
    shipping d-tags, `conduit-order-notification`) keep "conduit": changing
    them would break orders between apps.
- Reads still allow private `wss` hosts for foreign read grants; every
  production read source filters to public hosts first.

## From the real-payment run (2026-11-25)

Run from `main` (with `@getalby/sdk` 9) with the owner's wallets on a
controlled relay, 21-sat orders, first with Conduit's apps, then with a
generated shop and seller template pair (shop on port 3000, seller app on
3001, the pair the code links). Pay now, merchant invoice confirmed
automatically by the seller's wallet, decline, accept, cancel and reopen
(stock 4, 3, 4, 3), shipping and completion all worked in both. Found:

- Fixed (#28): "Sending receipt to merchant" stayed in progress on every
  completed order; the shop now shows "Payment confirmed" and "No receipt
  needed" when the merchant's confirmation is the only evidence.
- Fixed (#28): Send order (and Hold to zap out) could end with no message
  (silent stops; relay steps with no time limit). Now each stop says why,
  the buttons read "Sending order…", and relay steps end after 60 s with
  "Couldn't reach a relay; the order was not sent", without any chance of a
  second order.
- Fixed (run-findings-2): the seller app's product Share button vanished
  with no hint when `app.shopUrl` is unset (the template default), and in
  mock mode it linked to the live shop; mock mode now never links to a
  configured live app, and the Products page names the setting.
- Open, to check in the next paid run: the shop's own wallet payments were
  not recorded as paid (the NWC `pay_invoice` reply carried no payment
  secret, or came after the 60 s wallet limit), so the attempt stayed
  unclear and no receipt was sent; the seller's wallet confirmed instead.
  The owner's wallets are coinos, whose missing payment secret is listed in
  the 2026-11-24 run. Next run: capture the shop's order record and try a
  second NWC provider.
- Tested 2026-11-30 (see the 2026-11-30 run): on a local relay a pay-now order paid from an outside
  wallet (not the wallet connected in the shop) sends no proof on its own,
  because the shop waits for a zap receipt a provider cannot publish to a
  local relay. The buyer's "Report payment to merchant" button covers it
  (the seller gets Confirm payment once the report arrives); try it in the
  next paid run. Documented in both templates' `AGENTS.md`.
- Fixed 2026-11-25 (known-issues-1): a signer that takes over 60 s got the relay message; it now reads
  "Your signer or the relay didn't answer in time; the order was not sent."
  Still open: if a relay accepts an order after the limit, the buyer's own
  copy and the companion notice are not started.
- Fixed 2026-11-25 (known-issues-1): the order header showed "Waiting for merchant" on a paid order; a
  receipt marked "retry needed" asked for a resend after the merchant
  confirmed.
- Fixed 2026-11-25 (known-issues-1): on the seller app, a buyer profile link with no shop address was a
  relative `/npub…` path with no route (now plain text).
- Fixed 2026-11-25 (#31): test files are type-checked (`bun run
typecheck:tests`, in CI); `template:check` and `conduit:check` run in CI.
- Fixed (checked 2026-11-30, known-issues-19): the hooks wiring the new display rules (the first-read hold, the
  hand-off subscription, the 5 s re-read for the acceptance retry) has no
  test (no DOM in `bun test`); the rules behind them are tested. The next
  browser run should look at the Orders pages right after checkout.
- Open, held for the owner (2026-11-26; checked 2026-12-01: unchanged, and
  it also covers the empty-catalog text logged under the 2026-11-24 run):
  the curated seller list takes only
  hex keys, lives in its own data file rather than `shop.config.ts`, and a
  new template shop shows no products until it is filled (list its paired
  seller by default, or an empty state saying where to add sellers).
- Test procedure: browser tabs left open across relay restarts re-send their
  saved messages to the new relay on the same port; close the tabs and clear
  `localhost` site data between runs.

## From the real-payment run (2026-11-30)

Run with the owner's coinos wallets on a controlled relay (Vite mock mode,
`VITE_LIGHTNING_NETWORK=mainnet`), Conduit's apps at `known-issues-21`, 21-sat
mug plus a 1-sat shipping rate. The two test accounts' profiles, the shipping
rate and the listing were set up on the local relay only.

- Worked with real money: pay now with the shop's connected wallet ("Hold to
  Zap out") through paid, shipped and complete; order first (accept, invoice,
  pay, confirm, ship, complete); an outside-wallet pay-now order through the
  buyer's "Report payment to merchant" and the seller's Confirm payment;
  cancel and reopen; stock 5 → 4 → 3 → 4 (cancel) → 3 → 2, as the orders
  required.
- Coinos again returned no usable payment secret: both connected-wallet
  payment proofs carried only the invoice, so the seller confirmed by hand
  (known; listed in the 2026-11-24 run).
- Fixed in known-issues-22 (see the status review): the report step that was
  easy to miss; no seller confirmation before an invoice; the notice's Retry
  not re-opening a message after a 30-minute idle tab signed in with an
  extension (the order stayed hidden until "Retry opening" in the evidence
  panel); the hidden explanation for a wallet that cannot pay.
- Logged for the owner: refunds (status review). The empty-wallet NWC code
  could not be captured: checkout withholds pay now for a wallet whose
  reported balance is too low.
- Test procedure: a template shop lists only curated and followed sellers,
  so a test seller needs a follow from the test shopper (or a scratch edit of
  the curated list) before its product shows.

## From the template-pair run (2026-12-01)

Run by the owner on the shop and seller templates generated from
`known-issues-25` (#68), on a local relay only (Vite mock mode,
`VITE_LIGHTNING_NETWORK=mainnet`), with LNbits wallets over NWC for both
sides (coinos was down) and no seller Lightning address, so the seller
worked invoice-only. Test seller "Mugworks", test shopper, 21-sat mug, 1-sat
shipping, set up on the local relay only.

- Worked with real money: order first, the seller accepted (listing signed
  with the extension, stock 5 → 3) and sent an invoice from the LNbits
  receiving wallet; the shopper paid it with "Pay with wallet"; 10 s after
  the shopper's payment proof the seller app published paid with evidence
  `merchant_wallet` on its own, exactly once. LNbits returned the payment
  secret in its replies (coinos did not).
- Worked: Confirm payment received offered before an invoice on an accepted
  order (batch 22), with the wallet check in its dialog; cancelling that
  order returned its stock.
- Not run: the pay-now items (the payment panel's report step, the price
  warning on Confirm payment, the wallet-constraint note) need a seller
  Lightning address.
- Open: "Wallets: Needs completion" on the seller's home and header checks
  only for a profile Lightning address (`isPaymentsComplete`), so a seller
  with a working receiving wallet is told setup is incomplete. Nothing is
  blocked (`paymentCapability` is already `invoice_only`). Recommended:
  show "Invoice only" with "Add a Lightning address so buyers can pay at
  checkout", and "Needs completion" only when there is neither.
- Open: the seller's invoice source "My receiving wallet" is the first
  wallet marked as the default for receiving. With a coinos wallet still
  marked default while coinos was down, every invoice failed with "Open the
  selected receiving wallet in Wallets and try again.", which names neither
  the wallet nor the cause (the provider's error is replaced on purpose, as
  it can carry secrets). Recommended: name the wallet, and say when it did
  not answer.
- Open: with an extension that holds one account at a time and both apps
  open in one browser, switching the extension's account for one tab
  silently changes the other tab's account on its next read or reload. The
  shop then showed the seller's (empty) Orders, and an order-read notice
  appeared until a reload. Recommended: notice when the signer's account no
  longer matches the session and ask to sign in again.
- Open (owner, UI): the direct-message count in the header stays the same
  after the buyer or seller opens the messages, reads them and closes them;
  it should drop as messages are read.
- Test procedure: automatic payment confirmation can only be seen on an
  order-first order whose invoice the seller created from its receiving
  wallet; give the shop its own sign-in key (or a second browser profile)
  when the extension holds the seller's account.

## After the merge (2026-12-01)

Found on `main` after the merge of #68 (merge commit `591c43ba`) and the
three Dependabot updates that followed it.

- Fixed in #79 (`cross-spawn` pinned to 7.1.0). `Bun audit` (the
  Dependency Security workflow, `.github/workflows/dependency-security.yml`)
  fails on `main`: a new
  advisory, GHSA-ghv9-86vm-4v8m (critical, Windows only: command injection
  when spawning batch files), for `cross-spawn` 7.0.6, which `eslint` pulls
  in. Fixed in `cross-spawn` 7.1.0; a pin would go in the root
  `package.json` `overrides`. Not caused by the merge: `main` had 7.0.6
  before it.
- Fixed in #71: the root `package.json` `overrides` pinned `postcss` to
  8.5.32, so Dependabot's bump of `postcss` in the templates alone (#66)
  would not have taken effect (the templates asked for `^8.5.33` while the
  lockfile held 8.5.32). #71 raised the override to 8.5.34 (and
  `source-map-js` to 1.2.4) together with the templates.
- Devin's review comments left after the merge, from #60, #61, #68 and the
  Dependabot PRs (replies are on each thread):
  - Fixed (known-issues-26, #72). Checkout (#60): when a low balance or budget starts the automatic wallet
    refresh, the amounts are kept but marked "checking", and checkout treats
    the wallet as eligible while the refresh runs. Pay now can then send the
    order with a wallet the refresh will show is too low (the payment fails
    at the wallet; the order is already sent). Keep the last known block
    until a refresh clears it.
  - Fixed (known-issues-26, #72). Cart (#60): after a purchase captured from the in-memory cart (a cart
    write had failed), cleanup leaves matching units in the stored cart;
    "Continue payment" after a reload can then remove those units, including
    ones added later, because memory-cart orders carry no batch identity.
  - Fixed (known-issues-26, #72). Price binding (#61): `useBtcUsdRate` serves a stored rate before refresh
    and after a failed fetch; acceptance converts fiat lines with it without
    checking its age. Treat an expired observed rate as unavailable
    (`isPricingRateQuoteFresh`).
  - Fixed (known-issues-26, #72). Price binding (#61): the 10% fiat allowance uses `Math.floor`, so an
    11-sat listing accepts a 9-sat quote (18% below). Use `Math.ceil`.
  - Fixed (known-issues-26, #72). Invoice suggestion (#61): `suggestOrderInvoiceAmountSats` returns
    "unverified" at the first line without a listing or rate, so a later
    line's currency mismatch is not seen; the screen then offers the price
    override, and confirmation still refuses.
  - Inbox setup (#60): `deliverPendingKind` waits for every relay before
    recording any acknowledgment, so setup can say "not delivered" at nine
    seconds although one relay already accepted the list.
  - Invoice form (#61): after acceptance on another device, the fiat quote
    is checked against the current rate again, so the amount can be left
    blank although the order is accepted.
  - Batch 25's accept-first step (#68), which the screens do not reach
    today: a cancellation in another tab during the wallet lookup is not
    seen before stock is set aside; Wallets shows no "Retry payment checks"
    for a pass that only had refusals; the refusal notice stays after the
    seller confirms the order by hand.
  - Fixed in #71. Dependabot (#62, #64, #66): the PRs update the templates' `package.json`
    but not the Conduit overlays (`conduit/shop/package.json`,
    `conduit/sell/package.json`). `bun run conduit:build` requires them to
    be identical and stops; `conduit:check`, which CI runs, does not compare
    them. Dependency updates must change both, and the check should compare
    them. On `main` today the overlays match (those PRs were not merged);
    #71 applies the updates to both and makes `conduit:check` compare the
    manifests, and closes the Dependabot PRs.
  - Fixed in batch 28 (#75). `tldts` 7.6 (#67):
    `normalizeCheckoutSourceDomain` no longer accepts `softr.app`, so a
    referral saved from `store.softr.app` by the older build is cleared when
    the shopper comes back.
  - Size ratchet (#60, #61): batches 23-25 grew files already over 500 lines
    (the cart repository, `order-actions.ts`, the Orders screen and their
    tests); see the existing "Files over 500 lines" row.
- Fixed 2026-12-01 (known-issues-26, #72; money path, from Devin's review
  of #60 and #61):
  - An observed exchange rate older than checkout's 5-minute quote limit
    (`CHECKOUT_QUOTE_MAX_AGE_MS`) now counts as no rate for a new fiat
    acceptance: Accept order and the automatic payment check refuse with
    "Refresh exchange rates before accepting this fiat-priced order.", and
    the invoice amount is not filled in. Configured rates, the
    saved-acceptance replay, an accepted order's invoice and "Accept
    buyer's price" are unchanged.
  - The 10% fiat allowance rounds up (an 11-sat listing refuses 9 sats).
  - The invoice suggestion checks every line; a blocker on any line wins
    over "unverified", so Confirm payment shows the blocker instead of
    offering the buyer's price.
  - Checkout keeps the last balance or budget read in force while a re-read
    runs and after one fails, until a read shows enough, so Pay now is not
    offered meanwhile ("Show invoice for manual payment" stays available).
  - A purchase captured from the in-memory cart saves its stored-cart
    removal with a per-order id (`removalId` in `checkoutPurchase`); the
    queued cleanup and the order recovery apply it once (`appliedRemovals`),
    and a tracked order is never matched by content.
- Logged (known-issues-26): the invoice suggestion is not recomputed as
  time passes, so a quote that ages past 5 minutes while an order stays
  selected keeps its prefill (acceptance still checks the age at the
  click); in a hidden tab the rate is not refetched, so fiat acceptance
  there, including the automatic check, waits for the tab to be shown, and
  Orders has no rate-refresh button; a tracked cart removal is applied once
  only while the stored cart keeps its id among the last 32
  (`APPLIED_REMOVALS_KEPT`), the same window the waiting-removal replays use;
  a tab that never had a stored cart gets no tracked removal, so its orders
  still match by content.

## After batches 27-31 (2026-12-02)

Merged on `main`: #74 (batch 27), #75 (batch 28), and #82, which carried
#76, #77 and #78 (batches 29-31; they had been merged into their stacked
branches, not `main`). Also the `Bun audit` pins #79 (`cross-spawn` 7.1.0)
and #81 (`minimatch` 11.0.9, GHSA-cf2h-pxjq-68xw, published 2026-12-01).
Tests 995 → 1,058; root API 608 names; boundaries 300 → 299.

- Fixed in batch 27 (#74): the payment service's five direct storage calls
  go through its dependencies; the shipping policy form takes an id source;
  the price preference hook goes through a platform-web store; the unused
  conversation `textQuery` and thread `limit` are removed; the publishing
  comment moved to `order-publish.ts`; `restructure-map.md` says its paths
  are as of `7a00d988`; `internal.ts` no longer exports `db`; four protocol
  Lightning functions renamed (`…ForNetwork`); one settled-stock rule
  (`isPendingStockDeliverySettled`); the 9 checkout hook lint lines removed;
  `ConduitBrowserLocation` and `inferConduitAppOrigin` removed from the root;
  the display copies use the root's `formatSats`, `titleCase` and
  `getConversationPreview`, and one `withTimeout` in `protocol/kernel`
  (owner's ruling 2026-12-01; this closes the "Display copies" decision).
- Fixed in batch 28 (#75): an empty, healthy catalog says "No product
  listings found yet."; a renamed listing is caught at checkout; a referral
  from a subdomain reads as its registrable domain and one saved by the
  older build stays readable; both flows record the Lightning address read
  fresh first; the checkout breadcrumb names each step; the inbox lookup
  starts when checkout opens and a send that waits shows "Finding the
  seller's inbox…" (owner's ruling; the 9 s limit is kept, and since
  `bc95d6de` the wait at send is capped at 9 s too); two pinned scenario
  cases (the evidence wait, the fresh-profile check).
- Reverted (`bc95d6de`): batch 28's move back to the stored cart after a
  storage failure. The tab stays in memory until reload, as before, which
  is safe. Devin's six findings are the design notes for a redesign: edits
  made after recovery target the memory cart's old ids, so they can miss
  their line or remove another tab's; a recovered memory-cart order leaves
  its memory-only bought items to be merged back; a tab whose first storage
  read failed drops new units of a product already stored; a replayed
  cleanup subtracts the bought quantity twice (baseline changes must be
  idempotent by removal id); a line's listing snapshot is lost after an add
  and a remove (reconcile surviving lines, not only new batches); a tab that
  never had a stored cart can never rejoin.
- Fixed in batch 29 (#76): mock mode checks a pasted invoice and sends it as
  pasted (it must be a regtest invoice; generated sources still send the
  mock invoice); "Paid: your payment proof matches the invoice" on the
  buyer's page with no local record; an older paid message that names no
  evidence reads apart from a confirmation by hand; the sign-in write is
  read back and session comparisons ignore key order; messages and manual
  stock updates take the per-order lock; a stock update awaiting delivery
  keeps its line ("Awaiting delivery"). Devin's fix-up (`278f5715`): a
  restore whose remote-signer metadata the browser drops fails, installs no
  authority and keeps the pairing for a later attempt.
- Fixed in batch 30 (#77), the owner's storage decision of 2026-12-01:
  database version 2 adds an index of write intents by shipping event id
  and the shipping outbox's `pendingSince` (so `listPendingIds` reads index
  keys only), and the never-pruned `profileFrontiers` table (`35e38f55`).
  The profile cache keeps the newest 5,000 once a write passes 5,500 rows,
  never the signed-in account or either party to an open order, including
  buyers of the seller's open received orders. A tab whose database another
  tab upgrades shows "This page was updated in another tab. Reload to keep
  going." For this first bump, tabs opened before the deploy run version-1
  code and cannot show it: Dexie 4 reopens the upgraded database in them and
  they keep working, and version-2 code fills in the rows they write. The
  money-path parts (the kept profile frontier at checkout and on payment
  retries) are in `money-path-findings.md`.
- Fixed in batch 31 (#78): about 600 lines of pure shopper-trust helpers
  moved to `protocol/identity/` (`shopper-trust.ts` 1,788 → 1,217 lines),
  byte-identical apart from export keywords, one line wrap and one
  structural type.
- Closed under the owner's ruling of 2026-12-01: the `example.com` image
  refusal (the domain is reserved, by design); the pre-2026-11-23
  wallet-confirmation checkpoints (old dev profiles only); the Orders hang
  (the local-relay order runs behind #74-#78 went through the seller's
  Orders page each time, and none reported a hang).
- Logged as follow-ups (Open rows):
  - Batch 27 (Devin #74): `withTimeout` stays in `protocol/kernel` (its only
    callers, the signers and NWC, may import only `protocol/` and
    `engine/ports`) and runs real timers; it moves behind a clock port if
    one is added.
  - Batch 28 (Devin #75): for a seller with no inbox list, the 9 s cap
    covers only the wait for checkout's earlier lookup; the publish then
    looks the inbox up itself inside the 60 s send limit, so a send can
    wait about 9 s + 60 s (by design). The rule for re-reading an
    incomplete follow list (`isFollowListUnconfirmed`) sits in the shop
    template; it moves into core with the next root API change.
  - Batch 29 (#76): the remaining sign-in storage cases from the core split
    (revocation markers are never removed; `writePendingLocalKeyRemoval`
    and `clearPendingLocalKeyRemoval`, the removal journal); the message box
    and the order buttons are not greyed out while the other runs (the lock
    refuses with "Another order action is already in progress.").
  - Batch 30 (#77): two full scans of write intents remain, by
    `listingJobId` (already indexed) and by `stockCheckpointId`; the three
    old tables (`orders`, `messages`, `orderMessages`) were planned for
    removal in version 2 and need a later version. From Devin's re-review
    (`fb39b505`): the unscoped local profile scan
    (`forEachCachedProfilePage`) reads only `profiles`, so a row a
    version-1 tab rewrote older can show its older name in local search
    (display only); the seller's own invoice issuance and profile edit
    refuse until a fresh read when their own row is older than the kept
    frontier, which only happens after a version-1 tab rewrites it (fails
    safe).
  - Batch 31 (#78): no test covers shopper trust, so the byte-identical
    move is the only evidence it changed nothing;
    `merchant-saved-invoice-query` and `private-inbox-pending-list`
    (`packages/core/tests/`) depend on timing (`merchant-saved-invoice-query`
    failed once during batch 31 and passed on every re-run).
- Logged for a decision (Decisions rows), both from Devin's review of #76:
  - A restore whose authority claim the browser refuses to save
    (`AuthConnectionInvariantError` "authority") still retires the remote
    pairing; only a dropped metadata write keeps it
    (`shouldRetireRemoteSignerAfterRestoreFailure`). Keep, or treat it as a
    storage failure too.
  - A closed order with stock delivery pending hides the signed quantity
    change (`shouldShowOrderStockAdjustment`) while the delivery notice
    still offers a retry. Showing it would also bring up the restocking
    prompt and "Message buyer", so it needs closed-order wording and a
    decision on whether closed orders offer stock retries at all.
- Owner decisions of 2026-12-02 (`decisions-log.md`): D2, D6, D7 and D14
  keep today's behaviour (Completed); D1, D3, D4, D5, D8, D9, D10, D11,
  D12, D15 and D16 are Open rows starting "Decided:"; D13 waits until a
  seller hits it (a "Watch:" row). The #77 question is answered (a): the
  database state reaches the notice through `<html
data-database-connection>`, with no new root export.
- Devin's last reviews, posted as #75 was retargeted and #82 opened
  (2026-12-02; Open rows, all on `main`):
  - #75 (🟡): after a seller renames an item, `getCartCommerceFingerprint`
    still blocks checkout once the buyer has reviewed the new title; the
    product page refreshes the cart line only when adding a unit, so at the
    stock limit the buyer must remove and re-add the item.
  - #75: `waitForSellerInbox` measures the inbox's age from when checkout
    cached it, `resolveInboxDeclaration` from the relay observation, which
    can be older, so a send can wait for a fresh relay read without showing
    "Finding the seller's inbox…".
  - #75: `placeCheckoutOrder` enters signing before order first's profile
    lookup, so with a buyer inbox already known the signer prompt can show
    while checkout is still reading the profile.
  - #77 (🟡, money path): Orders' retry does not say why a payment was
    blocked when the merchant's newest profile is unheld
    (`money-path-findings.md`).
  - #77: the unscoped local profile scan (the Open row above).
  - #82: with more than 500 protected profiles outside the newest 5,000,
    pruning leaves the cache above its trigger, so every new profile
    reopens the order inbox before the profile read returns.
  - #82: the mock-mode invoice test changes the generator's mock flag, not
    the configured network, so regtest acceptance and mainnet rejection in
    mock mode are untested.

## After batches 32-34 and the configuration pass (2026-12-03)

Merged on `main`: batches 32-34 (#84, #88, #89), money-path batches 35-37
(#85-#87, in `money-path-findings.md`), the configuration design (#90), C4
(#91) and C1 (#92). On the release branch, to merge in this order: the Bun
types (#93), C2 (#94), C3 (#95), C5 (#96) and the packaging PR (#97). Tests
1,058 → 1,224; root API 608 → 610 (C2 removed one name, C3 added three).
Owner's release scope (2026-12-02): only critical issues before the first
npm release; batch 34 is the last fix batch before it.

- Fixed in batch 32 (#84), the owner's decisions of 2026-12-02: no second
  invoice while one the order's messages say was sent can still be paid
  (D1, `canMerchantIssueOrderInvoice`; also a money-path row); a saved paid
  update whose send failed is sent as saved when only the seller app's
  NIP-89 `client` labels changed (D4; also a money-path row); pay now no
  longer puts the price quote in the order message or the saved record
  (D5); the "unclear" payment state shows the wallet's own NIP-47 code and a
  short, safe message (D3, the display part); the mock-mode invoice test
  sets the configured network and checks regtest acceptance and mainnet
  rejection (Devin #82, test only).
- Fixed in batch 33 (#88): Retry with no usable relay says "Contact the
  seller, or discard this unsent order and order again." and offers
  Discard, only while no relay acknowledged the order and no payment state
  was touched (D8); the cart says when a line was set aside (D9); the empty
  products page names `src/data/market-merchants.json`, and the list
  accepts `npub` keys (D10); neutral tip wording, or the store's
  `tips.message` (D11); the shop guide says visitors can tip with guest
  checkout off (D12); a renamed item at the stock limit no longer blocks
  checkout (Devin #75). Also the money-path decision C: the seller's invoice
  form warns when the amount differs from the order total.
- Fixed in batch 34 (#89): generated projects ship with a lockfile,
  refreshed by `bun run template:lock` and installed with
  `--frozen-lockfile` by `template:check` (D15); the deployment profiles
  name no Cloudflare Pages project (D16); the profiles pruning never
  deletes count toward the 5,000 (Devin #82); order first reads the
  seller's profile before signing, and the inbox wait measures age from the
  relay observation (Devin #75). Also the batch 37 pins B and C (the order
  schema re-derives each line's shipping share; the tab that loses a
  payment-automation race counts the order as confirmed), in
  `money-path-findings.md`.
- Fixed in money-path batch 36 (#86): the Lightning address is published as
  typed, and comparisons ignore case. The invoice fetch still lowercases it
  (LUD-16 names are lowercase only; owner decision D).
- Fixed in C1 (#92): the seller's checks take an order's shipping only from
  the seller's signed shipping-policy quote. An order whose shipped lines
  have no quote is not confirmed automatically, gets no invoice prefill and
  shows "Shipping isn't priced by your shipping policy: confirm it
  yourself."; manual acceptance still works. Owner, 2026-12-02: fixed
  per-listing shipping (`fixed_standard`) and coordinated shipping count as
  unpriced for 0.1.0, and the seller confirms them by hand.
- Fixed in #93: `@types/bun` is pinned to 1.3.5, the version CI runs, so a
  1.4-only API such as `Bun.JSONC` fails the typecheck (it broke #89 in
  CI).
- Rechecked, still open: a mistyped `VITE_LIGHTNING_NETWORK` still passes
  the template build. Core's startup validation (`resolveLightningNetwork`
  in `config.ts`) stops the app at load with a message naming the setting,
  as since batch 6, but nothing checks it at build time. Two seller tabs:
  two automatic checks now send one paid update (the paid confirmation is
  staged by a logical id, and the losing tab counts it as confirmed since
  batch 34), but a check in one tab and Confirm payment in the other can
  still both publish paid, because only the wallet-evidence update is
  staged that way.
- Logged as follow-ups (Open rows):
  - Batch 32 (#84): a wallet that sends a NIP-47 code not in capitals shows
    no code on "unclear" (the code stays in `lastError`); a device with
    only the order history cannot resend the sent invoice (it has no saved
    bytes), and the notice says to resend from the device that made it;
    the empty-wallet code (D3) is still to be captured in the next paid
    run.
  - C1 (#92): the seller's checks should read the seller's own fixed-rate
    option instead of counting fixed per-listing shipping as unpriced.
  - Packaging (#97): the published `dist` uses extensionless relative
    imports, so it needs a bundler (Vite) or Bun; the package README says
    so.
- Logged for a decision (Decisions rows): Conduit's overlay still points its
  source link and bug reports at `Conduit-BTC/conduit-mono` (C2, #94);
  `CheckoutPaymentProgress`, the component that shows the checkout loading
  lines, has no caller (C4, #91); the `LICENSE` legal-text exception now
  names `conduit/common/src/legal/versions/` (C4, #91).

## Owner answers (2026-12-03)

- Conduit's About page source link, both apps' bug-report links,
  `SECURITY.md` and the issue template's security link now name
  `Conduit-BTC/core-commerce`. The About page's contributor list still
  credits `Conduit-BTC/conduit-mono`, where the code was written; the
  repository is private for now, so the source link works only for its
  members until it is public.
- `CheckoutPaymentProgress` had no caller and is deleted, with the
  `checkoutLoadingLines` brand setting it alone read (both Conduit apps'
  lines, the templates' empty setting and its test).
- The `LICENSE` legal-text exception stays a Decisions row until the owner
  has reviewed it.
