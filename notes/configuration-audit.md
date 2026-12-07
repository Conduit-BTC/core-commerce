# Configuration audit (C0)

Re-audit of hardcoded configuration on `main` at `38131e52`, checked against
the owner's earlier gist ("Hardcoded variables in core-commerce"), which was
written on an older checkout. It feeds `config-design.md`, phases C1–C5.
Read-only: nothing in the repository was changed.

How config works now (verified):

- Core reads no environment. `defineConduitConfig(input)` → `configure()`
  (`packages/core/src/config.ts:920`, `:1180`). Store settings are
  `ConduitSettingsInput` (`config.ts:434-532`: `app`, `catalog`, `checkout`,
  `tips`), validated in `resolveConduitSettings` (`:741-837`).
- Both templates' `src/env.ts` call `configureConduitApp(env)` →
  `conduitAppConfigInput` (`config.ts:1284-1346`). This is **the Conduit
  preset**: it passes `CANONICAL_APP_RELAY_DEFINITIONS`, the canonical
  backplane and zap relays, and falls back to `wss://relay.conduit.market`
  when `VITE_DEFAULT_RELAY_URL` is empty. So every template app runs on
  Conduit's relay set unless it stops using the preset (see D1).
- `conduit/{shop,sell}` overlay `*.config.ts`, legal routes, icons, vite
  metadata and `market-merchants.json` (891 keys) on top of the templates via
  `scripts/conduit/make_apps.ts`.

Scope: `packages/core/src`, `packages/ui/src`, `templates/*/src`,
`templates/*/*.config.ts`, `templates/*/{scripts,standalone}`, `conduit/*`,
`scripts/`, `.env*`, `deploy/pages-profiles.json`. Tests, generated files and
lockfiles excluded. Legal text bodies are listed once, not audited:
`packages/ui/src/legal/versions/product-legal-v{1.0-2026-08-09,1.1-2026-08-09,1.2-2026-09-17,1.3-2026-09-17}.tsx`.

Status vs gist: **confirmed** (same file and value; line may have shifted),
**moved** (other file now), **changed** (value or behaviour changed),
**already configurable**, **gone**, **new** (not in the gist).
Tiers per the design's placement rule: **owner** (`*.config.ts`),
**operator** (env / endpoints / relays), **integrator** (`advanced.*`),
**ceiling** (fixed bound, config may only lower), **wire/fixed** (never
config; includes pure presentation timings), **conduit-overlay** (must leave
core/ui/templates for `conduit/`).

## Summary

| Tier | Rows |
| --- | --- |
| owner | 40 |
| operator | 15 |
| integrator | 45 |
| ceiling | 25 |
| wire/fixed | 27 |
| conduit-overlay | 19 |
| — (gone) | 6 |
| **total** | **177** |

| Status vs gist | Rows |
| --- | --- |
| confirmed | 88 |
| moved | 15 |
| changed | 7 |
| already configurable | 5 |
| gone | 6 |
| new | 56 |

(Counted from the tables below: one row per distinct value or family. 121
rows trace to the gist, 56 are new. Section 0 rows are "confirmed" when the
gist's "already configurable" claim still holds.)

## 0. Already configurable (gist §1, re-verified)

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| Default relay + extra relay lists | `config.ts:393-428`, env `VITE_DEFAULT_RELAY_URL`, `VITE_SECOND_INBOX_RELAY_URL`, `VITE_{DEFAULT_RELAYS,APP_WRITE_RELAY_URLS,PUBLIC_RELAY_URLS,COMMERCE_RELAY_URLS}` | `network.*`; registry still Conduit's via preset | confirmed | operator | `network.*` (exists) |
| Lightning network | `config.ts:622-650` | `VITE_LIGHTNING_NETWORK`, default mainnet, typo throws | confirmed | operator | `lightningNetwork` |
| Cache API | `config.ts:539,1064` | `VITE_CACHE_API_URL` | confirmed | operator | `cacheApiUrl` |
| Pricing policy, fixed rates | `config.ts:541-543,1075-1082` | `signed-v1` default; `invoice-historical-1pct-v1` selects the "common" provider set | confirmed | operator | `checkoutPricingPolicy`, `fixedRates` |
| NIP-89 keys and d-tags | `config.ts:559-566,1070-1074` | d-tags now default from `app.clientTag` (`<tag>`, `<tag>-merchant`) | changed | operator | `nip89.*` |
| Store identity | `config.ts:435-469` | name "My Shop", shopUrl, sellerAppUrl, clientTag, previewHostPairs, stagingHosts | confirmed | owner | `app.*` |
| Catalog | `config.ts:470-483,757-782` | default `"combined"`; curated keys | confirmed | owner | `catalog.*` |
| Checkout flows, guest | `config.ts:484-505,784-834` | both flows; guest on; `requirePhone` false | confirmed | owner | `checkout.*` |
| Tips | `config.ts:506-531,839-888` | off; recipient/address/message | confirmed | owner | `tips.*` |
| Seller app extras | `templates/sell/sell.config.ts:199-217` | `nip89HandlerDTag`, `menuLink` | confirmed | owner | `sellerApp.*` |

## 1. packages/core

### 1a. Relays and network

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| Canonical app relay registry | `config.ts:41-78` | relay.conduit.market ("Marketplace Relay", icon `/images/logo/logo-icon.svg`, operator "conduit"), search.brainstorm.world, relay.ditto.pub | confirmed | conduit-overlay | `network.appRelays` (overlay passes it) |
| Derived `CANONICAL_*` relay sets, re-exported from core root | `config.ts:80-136`; `index.ts:847` | backplane = operator "conduit" | new | conduit-overlay | derived from `network.appRelays` |
| Preset fallback default relay | `config.ts:145,1288-1290` | first backplane relay (relay.conduit.market) | new | conduit-overlay | `network.defaultRelay` required, no fallback |
| Zap receipt relays | `config.ts:125-130,1294` | nos.lol, relay.ditto.pub, relay.primal.net, relay.plebeian.market | confirmed | conduit-overlay | `network.zapRelays` (exists) |
| Historical / retired relays | `config.ts:137-144`; `engine/runtime/order-relay-delivery.ts:43-49,147` | conduit-congee.fly.dev; validation also reads `CANONICAL_APP_BACKPLANE_RELAYS` directly | confirmed | conduit-overlay | `network.legacyCompatibilityRelays` or delete |
| Compatibility-lane host check | `config.ts:262-292,1009-1019` | production = hosts of `app.shopUrl`/`sellerAppUrl`; staging = `app.stagingHosts` | already configurable | operator | (exists) |
| Nostr Connect pairing relays | `react/AuthContext.tsx:182-185`; `config.ts:97` | relay.powr.build + first 2 **canonical** (not configured) relays | confirmed | operator | `signIn.pairingRelays` |
| Relay fan-out | `protocol/network/relay-plan.ts:268-270` | read 6, primary 4, broadcast 4 | moved | integrator | `advanced.network.fanout` |
| Relay health cooldown | `platform-web/relay/relay-health.ts:35-37` | 2 failures, 30 s → 30 min | moved | integrator | `advanced.network.cooldown` |
| Publish timeouts | `engine/runtime/relay-publish.ts:58-60` | 5 s / 10 s / 15 s | moved | integrator | `advanced.network.publishTimeoutMs` |
| Relay-list cache and reads | `protocol/network/relay-list-events.ts:10-12` | 24 h TTL, 6 s fetch, 4 s connect | moved | integrator | `advanced.network.relayList` |
| Relay-settings 7 d TTL | (gist `relay-settings.ts:178`) | no such value | gone | — | — |
| Relay scan timeout | `protocol/network/relay-settings-model.ts:132` | 4 s | new | integrator | `advanced.network.scanTimeoutMs` |
| Per-call read policies (connect / fetch / maxRelays / limit) | `engine/messaging/private-message-routing.ts:158-159,441-442`; `engine/account/account-network-mutation.ts:1362-1363`; `engine/account/media-server-preferences.ts:992-1006,1313-1326`; `engine/runtime/protected-inbox-history.ts:215-216`; `engine/runtime/owner-relay-list-evidence.ts:108-109`; `engine/catalog/product-reads.ts:927-932`; `engine/catalog/commerce.ts:2336-2337,3121-3122`; `engine/catalog/shipping.ts:1329,1371`; `engine/merchant/merchant-shipping-settings.ts:178,200,234-246`; `engine/merchant/shopper-trust.ts:150`; `engine/wallet/lightning-network.ts:162-163`; `engine/account/follows.ts:134-141,678`; `engine/account/shopper-presets.ts:61-65,242,295,396`; `engine/runtime/commerce-read-relay-plan.ts:95`; `react/useMerchantReadiness.ts:118-120` | connect 1.5–4 s, fetch 2–12 s, maxRelays 1–24 | new | integrator | `advanced.network.readPolicy` (one default + named overrides) |
| Relay transport bounds | `platform-web/relay/relay-executor.ts:203-207`; `relay-reader.ts:210-211,345-350,395`; `relay-writer.ts:15-17`; `public-event-verification.ts:29-30,56`; `protocol/kernel/relay-wire-limits.ts:2`; `protocol/kernel/signed-event.ts:40`; `verified-event-table.ts:24-25` | 512 KiB frame, 32 MiB/relay, 8 concurrent reads, idle 20 s, … | confirmed | ceiling | — (`protocol/limits.ts`) |
| Inbox / discovery caps | `protocol/messaging/inbox-declaration-resolution.ts:53-59,111`; `protocol/network/account-network-mutation.ts:37`; `engine/runtime/owner-relay-list-evidence-store.ts:62`; `engine/account/private-inbox-setup.ts:34,40` | 3/3/5/8 relays, 256 events, 5 min freshness, 3 inbox relays, 9 s wait | moved | ceiling | — |
| Relay hint caps | `protocol/network/owner-relay-list-evidence-record.ts:51`; `relay-hint-merge.ts:3`; `commerce-read-relay-plan.ts:5`; `engine/catalog/product-reference.ts:7-8` | 10 / 5 / 16 / 4, TLV 255 | new | ceiling | — |
| Inbox cutover grace | `protocol/network/inbox-declaration-evidence-record.ts:51-52` | 7 d, policy v1 | new | wire/fixed | — |
| Network target safety | `protocol/network/network-target-safety.ts:1,123-137` | URL ≤ 4096, blocked IPv6 ranges | new | wire/fixed | — |

### 1b. External services and endpoints

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| NIP-05 trust provider | `engine/shop/brainstorm-verification.ts:4-5,14`; `react/useBrainstormVerification.ts:14` | api.brainstorm.world/user/trustSignals, 30 s timeout, 1 h stale | confirmed | conduit-overlay | `trust.provider` (injected `TrustProvider`) |
| Blossom fallback media server | `protocol/catalog/product-image-plan.ts:10` | https://blossom.nostr.build | confirmed | operator | `media.fallbackServer` |
| Rate sources (trusted set) | `platform-web/rates/trusted-rate-provider.ts:6-9` | mempool.space, coinbase, frankfurter, open.er-api | confirmed | operator | `pricing.rateSources` |
| Rate sources (common set, `invoice-historical-1pct-v1`) | `platform-web/rates/common-rate-provider.ts:7-14`; selection `btc-usd-rate.ts:64-78` | mempool, coinbase, kraken, frankfurter, floatrates, ecb | confirmed | operator | `pricing.rateSources` |
| Rate fetch bounds | `trusted-rate-provider.ts:10-11`; `common-rate-provider.ts:22,62,185-186,321-322` | 6 s; 2 s per try / 6 s total; 128 KiB; fiat publication ≤ 7 d; mempool time skew 30 s / 10 min (gist named 6 s only) | changed | integrator | `advanced.pricing.fetch` |
| Rate refresh interval | `platform-web/rates/btc-usd-rate.ts:20-21`; `react/useBtcUsdRate.ts:51-56` | refresh 4 min, stale = max age (5 min), gc 30 min | new | integrator | `advanced.pricing.refreshIntervalMs` (must stay < `pricing.rateMaxAgeMs`) |
| Cash App deep link | `protocol/checkout/lightning-invoice.ts:130` | cash.app/launch/lightning/… | confirmed | owner | `payments.externalWalletLinks` |
| Mobile signer apps | `platform-web/signers/signer-platform.ts:9-12` | Clave connect URL, Amber F-Droid URL and package | confirmed | owner | `signIn.mobileSignerApps` |
| Bug-report link | (gist `config.ts:155`) → `bug-report.ts:26-55` | built from `build.sourceUrl` (`VITE_SOURCE_URL`); "" when unset | already configurable | operator | `build.sourceUrl` (default: see §4 X1) |
| NIP-05 / LNURL well-known paths | `engine/account/nip05-verification.ts:124`; `wallets/lightning-address/lnurl.ts:202` | protocol URLs | new | wire/fixed | — |

### 1c. Pricing, checkout, payments

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| Fiat underpayment tolerance | `protocol/orders/order-price-binding.ts:16,105-110` | 0.1 (10 %) | new | owner | `checkout.underpaymentTolerancePercent` |
| Rate max age | `protocol/pricing/index.ts:3`; `protocol/checkout/checkout-payment.ts:25` | 5 min (checkout aliases it) | confirmed | owner | `pricing.rateMaxAgeMs` |
| Product price currencies | `protocol/pricing/index.ts:101-133` | SATS, USD + 29 fiat | confirmed | ceiling | `listing.currencies` (subset) |
| Default listing currency | `protocol/pricing/index.ts:139-140` | USD | new | owner | `listing.defaultCurrency` |
| Shopper display default | `protocol/pricing/index.ts:142-161` | BITCOIN, unit "bitcoin" | confirmed | owner | `pricing.defaultDisplay` |
| Checkout-link limits | `protocol/checkout/checkout-intent.ts:5-8` | 8 KiB fragment, 6 KiB JSON, 20 lines, 100 units | confirmed | ceiling | `checkout.limits.{maxLines,maxUnits}` (≤) |
| Anonymous-zap cart limits 50/99 | (gist `anon-zap-checkout.ts:78-79`) | file is now 12 lines, no limits | gone | — | — |
| Inline quantity caps | `platform-web/storage-dexie/shopping-cart-repository.ts:830,834`; `engine/shop/checkout-intent.ts:48` | 99 per line, 100 per cart (literals) | new | ceiling | `checkout.limits.maxQuantityPerLine` |
| Checkout time limits | `engine/shop/checkout-session/relay-time-limit.ts:13,34`; `checkout-session/authorization.ts:30`; `react/useCheckoutPricingPreview.ts:14` | relay 60 s, best-effort 9 s, price refresh 5 s, retry 30 s | new | integrator | `advanced.checkout.*` |
| One-tap HUD zap TTL | `protocol/checkout/hud-zap-intent.ts:3` | 30 s | confirmed | integrator | `advanced.checkout.oneTapTtlMs` |
| Cart readiness leases | `protocol/cart/cart-readiness.ts:12,20,23,26` | 30 s / 60 s / 8 s / 3 concurrent | confirmed | integrator | `advanced.cart.readiness` |
| Guest local retention | `protocol/checkout/order-lifecycle-rules.ts:15` | 24 h | confirmed | ceiling | `checkout.guest.localRetentionMs` (≤ 24 h) |
| Payment claim leases | `protocol/checkout/order-lifecycle-rules.ts:257-259` | 15 s / 30 s / 5 min grace | confirmed | wire/fixed | — |
| Prior expired manual invoices | `protocol/checkout/order-lifecycle-rules.ts:16` | 32 | confirmed | ceiling | — |
| Default invoice expiry | `engine/shop/order-payment-service.ts:179`; `protocol/orders/merchant-order-phase.ts:204` | 1 h (two copies) | confirmed | owner | `payments.invoiceExpiryMs` |
| Zap-receipt scan timings, wallet pay timeout | `engine/shop/order-payment-service.ts:171-178,1887` | scan 5 s, last look 3.5 s, rescan 10 s, expiry grace 10 min; pay 60 s | confirmed | integrator | `advanced.payments.*` |
| Seller auto-confirm cadence | `react/useMerchantPaymentAutomation.tsx:195-196,218` | NWC info 60 s, verification 30 s | new | integrator | `advanced.payments.autoConfirmIntervalMs` |
| Tip amounts | `protocol/checkout/project-tip-authorization.ts:3-4,12` | min 100 sats (also in message text), presets 111 / 1 111 / 11 111; Conduit recipient no longer here | changed | owner | `tips.minSats`, `tips.presetsSats` |
| Checkout partner registry | `protocol/checkout/checkout-partner-registry.ts:11` | empty | confirmed | integrator | `checkout.partners` |
| Public zap note length | `protocol/checkout/checkout-payment.ts:403-410` | 280 chars | new | ceiling | — |
| LNURL fetch bounds | `wallets/lightning-address/lnurl.ts:20-21,108,262` | 10 s, 64 KiB, cap 30 s, 15 s | new | integrator | `advanced.wallets.lnurl` |
| NWC timeouts | `wallets/nwc/nwc.ts:130,254,319,372`; `wallets/nwc/buyer-nwc-session.ts:130-136`; `react/useWallets.ts:59,622` | connect [10, 15, 20] s (two copies), warm/balance 10 s, warm wait 20 s, rewarm 15 s, pay 60 s | confirmed | integrator | `advanced.wallets.nwc` |
| Wallet provider list | (gist `wallets/index.ts:5`) | no registry file; `wallets/{nwc,webln,lightning-address}` | gone | — | — |
| Wallet error message shown | `protocol/checkout/payment-rails.ts:33-36` | ≤ 120 chars, secret patterns hidden | new | wire/fixed | — |

### 1d. Catalog, listings, media, shipping

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| Listing needs a usable image | `protocol/catalog/listing-availability.ts:31-35` | `missing_market_image` | confirmed | owner | `catalog.requireImage` |
| Tag rules | `protocol/catalog/product-form.ts:37-41` | min 3, recommended 5–12, max 24, length 40 | confirmed | owner | `listing.tags.*` (≤ ceiling) |
| Variation limits | `protocol/catalog/product-variation-form.ts:38-41` | 3 axes, 64 combos, value 40 | confirmed | ceiling | `listing.variations` (≤) |
| Listing parser bounds | `protocol/catalog/product-schema.ts:7`, `:max(4096)`, `:max(5000)`; `product-event.ts:29-31,1039` | title 200, summary 5000, 12 images, JSON depth 3 | confirmed | ceiling | — |
| Image size limits | `protocol/catalog/product-image-plan.ts:16-21` | in 25 MiB / 8192 px / 40 MP; out 8 MiB / 4096 px / 16 MP | confirmed | ceiling | `media.image.maxOutputBytes` (≤) |
| Image upload timings | `protocol/catalog/product-image-plan.ts:11-15`; `platform-web/media/product-image-upload.ts:49` | auth 5 min, signer 60 s, capability 5 s, upload 45 s, verify 30 s; descriptor 64 KiB | confirmed | integrator | `advanced.media.*` |
| Raw feed read limits | `protocol/catalog/product-query.ts:8-11` | 600 / 100 / 1 200, overfetch ×6 | confirmed | integrator | `advanced.catalog.rawEventLimits` |
| Catalog read chunking | `engine/catalog/commerce.ts:175-181,1406-1416,1555,2117`; `engine/catalog/shipping.ts:72-75`; `protocol/shipping/shipping-option.ts:26` | author chunks 64×2, variations 200, ids 200/300, shipping 100/300/3/2, batch 50 | new | integrator | `advanced.catalog.readLimits` |
| Feed diversity window | `protocol/catalog/product-feed-diversity.ts:3` | 60 d | confirmed | owner | `browse.diversityWindowMs` |
| Seller page size | `protocol/catalog/client-hydration.ts:1` | 12 | confirmed | owner | `browse.pageSizes.sellers` |
| Product cache | `engine/catalog/product-cache.ts:71,1283` | 24 h TTL, 20 000 parse cache | moved | integrator | `advanced.catalog.cacheTtlMs` |
| `"conduit"` catalog-source alias | `config.ts:477,760`; `templates/shop/src/components/MarketBrowseNavigation.tsx:23` | accepted as "curated" | new | wire/fixed | — (stored/URL compatibility) |
| Listing delivery outbox | `engine/merchant/merchant-listing-delivery.ts:54-55`; `product-listing-delivery.ts:56-58`; `protocol/catalog/product-listing-delivery-job.ts:106`; `engine/merchant/local-product-shipping-delivery.ts:34-35`; `product-deletion-delivery.ts:62` | worker 15 s, concurrency 3/6, retry 30 s → 30 min, 10 attempts, shipping 6 attempts/8 jobs, lease 30 s | new | integrator | `advanced.outbox.listings` |
| Stock bookkeeping caps | `protocol/catalog/product-stock.ts:4`; `platform-web/storage/product-stock-store.ts:22` | 500 decisions, 100 deliveries | new | integrator | `advanced.storage.stock` |
| Max stock | `platform-web/storage-dexie/merchant-inventory.ts:14,19-20` | 2³¹ − 1 | confirmed | ceiling | — |
| Insufficient stock on accept | `platform-web/storage-dexie/merchant-inventory.ts:404,491` | refused | confirmed | wire/fixed | — (inventory safety) |
| Blocked shipping countries | `protocol/shipping/countries.ts:37-53` | AF BY CU ER HT IR KP RU SD SS SY TM UA YE | confirmed | ceiling | `shipping.blockedCountries` (may only add) |
| Strict-address countries | `protocol/shipping/address-validation.ts:101,484+` | US CA GB AU NZ (postal data tables) | confirmed | owner | `shipping.strictAddressCountries` (subset) |
| Shipping policy bounds | `protocol/shipping/shipping-policy-model.ts:41-54` | 100 bands, 500 rules, title 200 | new | ceiling | — |
| Default weight unit | `platform-web/storage/shipping-weight-unit-store.ts:13-18` | "g" | new | owner | `shipping.defaultWeightUnit` |
| Local dev port pairs | `protocol/kernel/app-links.ts:26-30` | [7000,7001], [5173,5174], [3000,3001] | confirmed | integrator | `app.links.localPortPairs` |
| Shop / seller hostnames | (gist `app-links.ts:15-27`) | gone from core; `app.shopUrl`, `sellerAppUrl`, `previewHostPairs` | gone | — | — |
| Pages branch alias length | `engine/catalog/app-links.ts:15` | 28 | new | wire/fixed | — |

### 1e. Identity, search, trust, sign-in

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| Profile field lengths | `protocol/identity/profile-schema.ts:13-19` | name 50, displayName 100, about 500, nip05 100, lud16 100 | confirmed | ceiling | `profile.maxLengths` (≤) |
| Profile freshness and cache | `react/useProfiles.ts:26`; `engine/account/profile-reads.ts:96`; `platform-web/storage-dexie/profile-repository.ts:13,16` | 30 min RQ, 5 min cache, 5 000 rows (prune at 5 500) | moved | integrator | `advanced.identity.profileStaleMs`, `advanced.storage.profileCacheLimit` |
| NIP-05 verification TTLs | `protocol/identity/nip05.ts:23-25`; `react/useNip05Verification.ts:33` | 6 h / 30 min / 5 min; RQ 5 min | confirmed | integrator | `advanced.identity.verificationTtlMs` |
| Search settle / min query | `protocol/catalog/search-policy.ts:1-2`; `react/useProfileSearch.ts:20,174-217` | 350 ms (two constants), min 2; RQ 30–60 s | confirmed | integrator | `search.settleMs`, `search.minRemoteQueryLength` |
| Profile search limits | `protocol/identity/profile-search-ranking.ts:5-26`; `engine/account/profile-search.ts:64-73` | 1 local / 2 network chars, 5 results, 4 relays, 200 ms cache budget, fetch 24, 1.5 s / 3 s, chunks 64×2 | moved | integrator | `search.profiles.*` |
| Account suggestions | `protocol/identity/account-search.ts:3` | 5 | new | owner | `search.accountSuggestionLimit` |
| Shopper trust evidence caps | `engine/merchant/shopper-trust.ts:70-83` | contacts 10, followers 500→250, activity/zaps/reports 500, reporters 250, relays 6/4/8, 5 s, verify 512/128 | moved | integrator | `advanced.trust.evidenceLimits` |
| Shopper trust cache and retention | `protocol/identity/shopper-trust.ts:3-4`; `platform-web/storage-dexie/cache-maintenance.ts:8-9`; `react/useMerchantTrustContext.ts:151` | fresh 5 min, degraded 30 s, snapshots 30 d / 500 rows | moved | integrator | `advanced.trust.cache` |
| Trust event parse bounds | `protocol/identity/shopper-trust-events.ts:16-19` | skew 5 min, 128 tags, 64 KiB, 16 KiB | new | ceiling | — |
| Follow-list writes | `protocol/identity/follow-list.ts:20` | true | moved | owner | `features.followWrites` |
| Shopper presets bounds | `protocol/identity/shopper-presets.ts:25-29,45-50` | password ≥ 16 chars ≤ 1 KiB, nonce 24, 8 / 16 KiB | moved | ceiling | — |
| Signer timeouts | `react/AuthContext.tsx:173-174,1493`; `platform-web/signers/auth-connect.ts:24-25`; `remote-signer.ts:53-54,1021,1280`; `auth-operation-lock.ts:10`; `nip46-rpc.ts:18` | inject wait 2 s / 1 s, approval 30 s / 4 s, remote 30 s / pair 120 s, verify 10 s, lease 240 s, replay 10 s | moved | integrator | `advanced.signIn.*` |
| NIP-46 permission list | `platform-web/signers/remote-signer.ts:55` | fixed list | new | wire/fixed | — |
| Guest browsing | `react/ConduitSessionContext.tsx:60`; `templates/sell/src/main.tsx:77` | market true, merchant false (prop) | already configurable | owner | `auth.allowGuest` |
| Media-server list bounds | `protocol/identity/media-server-list.ts:24-25` | 6 publish relays, skew 5 min | new | ceiling | — |
| App role names in core | `engine/runtime/nip89-app-identity.ts:38-45,57-60,79-82` | "`<name>` Market", "`<name>` Merchant Portal", English handler "about" | new | owner | `app.roleNames` (notices are matched by name: change with care) |
| Number/date locale | `protocol/pricing/index.ts:731,747,955,967,1275-1372`; `address-validation.ts:629`; `product-family.ts:126`; `product-variation-form.ts:153` (+ ui/templates, §2, §3) | "en-US" (19 sites) | new | owner | `app.locale` |

### 1f. Messaging, orders, storage

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| Message, file and note bounds | `protocol/messaging/commerce-message-codec.ts:106`; `private-file-message.ts:4`; `protocol/orders/order-schema.ts:171,375,384,406,414` (+ email 320, phone 80, address 200); `order-message.ts` | text 4 000, file 8 MiB, notes 2 000 (literal ×8) | confirmed | ceiling | `messages.maxAttachmentBytes` (≤) |
| Order delivery retries | `engine/runtime/order-relay-delivery.ts:38-40`; `engine/messaging/private-message-delivery.ts:801` | 60 s / 15 s foreground, lease 30 s, keep 24 h | confirmed | integrator | `advanced.outbox.orders` |
| Inbox sync and history | `react/useCommerceInbox.ts:56`; `storage-dexie/commerce-inbox-store.ts:72`; `engine/runtime/protected-inbox-history.ts:15-17`; `engine/messaging/commerce-inbox.ts:534,800`; `private-message-delivery.ts:249`; `private-file-upload.ts:100` | 30 s sync, lease 60 s, pages 50 / 512 / 15 s, 10 s timers, upload 45 s | new | integrator | `advanced.messages.*` |
| Newer message encryption flag | (gist `private-message-primitives.ts:941`) | file is 742 lines, no flag | gone | — | — |
| Order statuses | `protocol/orders/order-schema.ts:345-362`; `order-status.ts` | 10 statuses | moved | wire/fixed | — |
| Local cache pruning | `platform-web/storage-dexie/cache-maintenance.ts:4-7` | 35 MiB / 70 % → 24 MiB, fresh 24 h | moved | integrator | `advanced.storage.prune` |
| Staged checkout link / referral age | `platform-web/storage/checkout-referral-store.ts:5`; `checkout-intent-stage-store.ts:4` | 30 min | new | integrator | `advanced.checkout.stagedLinkMaxAgeMs` |
| Core React Query timings | `react/useMerchantOrders.ts:108,203,318`; `useInboxDeclaration.ts:154-155`; `useBuyerOrders.ts:110`; `useMediaServerPreferences.ts:259-260`; `useProductImageUpload.ts:261-262`; `useCartReadiness.ts:172,326`; `useMerchantReadiness.ts:38-39,184`; `useBlockedWalletRefresh.ts:7-8`; `useProjectTipReceipt.ts:40,49`; `useCheckoutOffer.ts:148,335` | 0 s – 5 min stale/refetch; order search cap 100 | new | integrator | `advanced.query.*` |
| Browser storage keys, DB and lock names | `platform-web/storage/*.ts`, `storage-dexie/database.ts:145`, `retired-databases.ts:9`, `signers/*` (`conduit:*`, `conduit-commerce`, `conduit-local-key`, …) | `conduit:` namespace | confirmed | wire/fixed | — |
| Protocol tag and d-tag names | `protocol/shipping/shipping-option.ts:24`; `shipping-policy-model.ts:14-15`; `catalog/product-event.ts:28`; `messaging/private-message.ts:28,42`; `commerce-message-codec.ts:69-78`; `orders/commerce-wire.ts:20`; `identity/shopper-presets.ts:15`; `shipping/merchant-shipping-settings.ts:12-13` | `conduit-default`, `conduit-shipping-policy`, `conduit_shipping_table`, `conduit` tag, … | new | wire/fixed | — |
| Schema / storage versions | e.g. `app-relay-registry.ts:21` (7), `product-draft.ts:20` (13), `inbox-store-model.ts:144` (5), `cart-repository-rules.ts:7-10` | migration-sensitive | confirmed | wire/fixed | — |
| Unit and encoding constants | `protocol/pricing/index.ts:1-2`; `checkout/lightning-invoice.ts:142-156`; `react/useTimeBoundaryNow.ts:3` | SATS_PER_BTC, BOLT11 word counts, max timer | new | wire/fixed | — |

## 2. packages/ui

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| Product legal: URLs, hosts, versions | `components/ProductLegalVersion.ts:5-60`; `legal/versions/*` | shop/sell.conduit.market, conduit.market, 4 pages.dev hosts, `conduit-product-legal-v1.3-2026-09-17` | confirmed | conduit-overlay | move to `conduit/` |
| Product legal page copy | `components/ProductLegalPageLayout.tsx:68-72,168,273-278,297-352` | "Conduit" ×11, link https://conduit.market/; only `conduit/*/src/routes/*.tsx` import it; templates ship placeholders | changed | conduit-overlay | move to `conduit/` |
| "Conduit" in other shared copy | (gist: ~24 lines in RelaySettingsPanel, SignerSwitch, …) | none left outside legal | gone | — | — |
| Secondary-relay label and qualification note | `components/RelaySettingsPanel.tsx:2206-2213,2231` | reads `CANONICAL_APP_RELAY_DEFINITIONS`, operator "ditto" | confirmed | conduit-overlay | read `config.appRelayDefinitions`; a `role` field |
| nostr.build links | `components/ProductImageUrlCollectionField.tsx:764-828`; `MediaServerPreferencesSection.tsx:335` | plans, site, blossom, tos, privacy | confirmed | operator | follows `media.fallbackServer` (provider links) |
| Onboarding link | `components/SignerSwitch.tsx:101,200-205` | https://nstart.me | confirmed | owner | `signIn.onboardingUrl` |
| Signer app names | `components/SignerAppChoices.tsx:7-29,106`; `RemoteSignerConnect.tsx:10`; `ClaveConnectButton.tsx:35` | Clave (iOS), Amber (Android) | new | owner | `signIn.mobileSignerApps` |
| Cash App button | `components/InvoicePayment.tsx:64-65`; `ProjectTip.tsx:220-221`; `CashAppIcon.tsx` | always offered | confirmed | owner | `payments.externalWalletLinks` |
| Guest price display | `components/InvoicePayment.tsx:80` | forced USD + sats | confirmed | owner | `pricing.guestDisplay` |
| Rate stale boundary | `components/InvoicePayment.tsx:62`; `ProjectTip.tsx:85,93` | `DEFAULT_PRICING_RATE_MAX_AGE_MS` | new | owner | `pricing.rateMaxAgeMs` |
| Tip presets / minimum | `components/ProjectTip.tsx:12-13,63,121` | reads core constants | confirmed | owner | `tips.*` |
| Checkout loading lines | `components/CheckoutPaymentProgress.tsx:6-23,50` | 18 jokes, 5 s rotation | confirmed | owner | `brand.checkoutLoadingLines` |
| Theme storage key | `theme/definitions.ts:2` | `conduit:theme-preference` | confirmed | wire/fixed | — |
| Theme names | `theme/definitions.ts:8-15` | night-market / day-market | confirmed | owner | `brand.themes` |
| About page logo, repo label | `components/AboutPagePanel.tsx:73-79` | props, neutral defaults | already configurable | owner | (props) |
| Contributors stale age | `components/AboutPagePanel.tsx:666-669` | 14 d | confirmed | integrator | — (template constant) |
| Hold-to-confirm | `components/HoldToReleaseButton.tsx:46` | 1 400 ms prop | already configurable | owner | (prop) |
| Accepted image types | `components/ProductImageUrlCollectionField.tsx:708` | jpeg, png, webp | confirmed | ceiling | `media.image.acceptedTypes` (subset) |
| Multi-file pick | `components/ProductImageUrlCollectionField.tsx:709` | multiple only for a configured server | changed | integrator | — |
| Attachment download | `components/PrivateAttachment.tsx:42,52` | 30 s timeout, revoke 30 s | confirmed | integrator | `advanced.messages.attachmentDownloadTimeoutMs` |
| Recovery preview | `components/CommerceInboxRecovery.tsx:257` | `slice(0, 4000)` literal | confirmed | ceiling | use the codec constant |
| Wallet label | `components/Wallets.tsx:789` | maxLength 80 | confirmed | ceiling | — |
| Wallet connect menu | `components/Wallets.tsx:172-181` | one item, "Connect an external wallet" | changed | wire/fixed | — (no key needed) |
| Unread env var | `ui/src/vite-env.d.ts:13`; `core/src/vite-env.d.ts:13`; `.env.example:37` | `VITE_BLOSSOM_SERVER_URL` typed, read nowhere | new | operator | wire to `media.fallbackServer` or delete |
| Presentation timings | `ShareLinkButton.tsx:62`; `RemoteSignerConnect.tsx:112`; `LocalKeyImportForm.tsx:79`; `AboutPagePanel.tsx:206`; `LightningStrikeOverlay.tsx:40,187`; `OrderConversationMessage.tsx:40` | 1.5–3 s, "en-US" | new | wire/fixed | — |

## 3. templates

### 3a. Both templates

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| Conduit relay preset in templates | `templates/{shop,sell}/src/env.ts:11-21` (`configureConduitApp`); comment `:20` | Conduit registry, zap relays, fallback relay.conduit.market | new | conduit-overlay | templates use `defineConduitConfig` with neutral `network`; overlay keeps the preset |
| Legal placeholders | `templates/{shop,sell}/src/routes/{privacy-policy,terms-of-service}.tsx` | "has not published … yet" | new | owner | (store replaces the file) |
| Protocol reference links | `templates/{shop,sell}/src/routes/about.tsx:22-43` | Open Markets spec, NIP-07/17/47/57 | new | wire/fixed | — |
| Dev server ports | `templates/shop/vite.config.ts:45`; `templates/sell/vite.config.ts:43`; `templates/shop/vite.ui.config.ts:13-14` | 3000 / 3001 / 7003 | new | integrator | (matches `app.links.localPortPairs`) |

### 3b. templates/shop

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| Product page size, search preview | `src/lib/clientHydration.ts:1-2` | 12, 6 | confirmed | owner | `browse.pageSizes.products`, `.searchPreview` |
| Account search candidates | `src/lib/accountSearch.ts:18` | 20 | confirmed | integrator | `search.accountCandidateLimit` |
| Catalog read policies and stale times | `src/hooks/useSellerDirectory.ts:121-138`; `useMarketBrowseModel.ts:126-132`; `useProgressiveProducts.ts:56-63,295-786` | 100 / 8 relays / 1.2 s / 2.5 s / 60 s; 12 / 4 s / 8 s / 20 s; 8 / 0.8 s / 1.2 s; stale 0–60 s | confirmed | integrator | `advanced.catalog.readPolicy`, `.staleTimes` |
| Cart suggestions | `src/routes/cart.tsx:197-257` | read 48 / 120, show 4, tag-overlap rank | confirmed | owner | `cart.suggestions.limit` (+ ranking fn) |
| Cart stale time | `src/routes/cart.tsx:917,1075` | 15 s | confirmed | integrator | `advanced.query.cartStaleMs` |
| Zap comment length | `src/routes/checkout.tsx:1723` | 280 (core repeats it) | confirmed | ceiling | reference core constant |
| Delivery resume interval | `src/main.tsx:129` | 60 s | confirmed | integrator | `advanced.outbox.resumeIntervalMs` |
| Tip receipt wait | `src/components/MarketProjectTip.tsx:82` | 60 s | new | integrator | `advanced.payments.tipReceiptTimeoutMs` |
| Curated seller list | `src/data/market-merchants.json` (empty); `conduit/shop/src/data/market-merchants.json` | 891 keys in overlay (gist: 893) | changed | owner | `catalog.curatedMerchantPubkeys` (exists) |
| Nostr link viewer | `src/components/ProductDescriptionMarkdown.tsx:46`; `RichProfileText.tsx:26,32` | https://njump.me/ | new | owner | `links.nostrViewer` |
| Presentation timings | `src/components/MarketCartHud.tsx:58`; `routes/products/$productId.tsx:58,224`; `CopyButton.tsx:25`; `routes/cart.tsx:286`; `$identityRef.tsx:368,497`; `profile.tsx:252`; `merchants.tsx:96` | 240 ms HUD, 5 rows, 1.4–1.8 s copy, 260 ms debounce | confirmed | wire/fixed | — |
| Sample product script | `scripts/sample-product.ts:13,30` | ws://127.0.0.1:7777, unsplash image | confirmed | wire/fixed | — (dev) |

### 3c. templates/sell

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| Low-stock threshold | `src/lib/productStock.ts:3,17` | 5, warning when stock ≤ 5 | confirmed | owner | `inventory.lowStockBuffer` |
| Product id suffix | `src/routes/products.tsx:317-318` | `Math.random().toString(36).slice(2, 8)` | confirmed | wire/fixed | — (bug, see D) |
| React Query timings | `src/routes/products.tsx:1170-1335`; `routes/index.tsx:280-299`; `routes/shipping.tsx:102,121`; `components/MerchantShippingPolicyEditor.tsx:89` | 5 s / 15 s / 30 s | confirmed | integrator | `advanced.query.*` |
| Shipping note length | `src/routes/orders.tsx:1556` | `maxLength={2000}` (gist :1525) | confirmed | ceiling | reference core constant (none exists yet) |
| Dashboard ranges | `src/lib/dashboard-charts.ts:56-90` | week / 30 d / 90 d / year | confirmed | wire/fixed | — |
| Storage keys | `src/lib/order-sort-preference.ts:3`; `productDraftReturn.ts:1-3` | `conduit:merchant:*` v1 | confirmed | wire/fixed | — |
| Area data | `public/places/*.json` (236) + `source.json` (sha256); `components/ListingAreaPicker.tsx:198-207` | GeoNames, CC BY 4.0 | confirmed | wire/fixed | — |
| Auth gate grace, tag debounce, copy reset | `src/routes/__root.tsx:42`; `components/ProductTagEditor.tsx:209`; `routes/profile.tsx:241,252`; `routes/orders.tsx:146` | 650 ms, 500 ms, 1.2–1.4 s | new | wire/fixed | — |

### 3d. conduit/ overlay and environment files (where Conduit values belong)

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| Store identity, hosts, tips | `conduit/shop/shop.config.ts:15-77`; `conduit/sell/sell.config.ts:15-48` | "Conduit", shop/sell.conduit.market, `conduit-market`, pages.dev pairs, receiver@conduit.cash, `9d92…7146` | confirmed | conduit-overlay | (in place) |
| Seller extras | `conduit/sell/sell.config.ts:63-66` | d-tag `conduit-merchant`, menu → https://conduit.market/ | confirmed | conduit-overlay | (in place) |
| Page origin metadata | `conduit/{shop,sell}/vite.config.ts:27` | shop/sell.conduit.market | new | conduit-overlay | (in place) |
| Root `.env.example` | `.env.example:37,43-44` | blossom.conduit.market (unread), d-tags conduit-market / conduit-merchant | confirmed | conduit-overlay | move to an overlay env file |
| Pages deploy map | `deploy/pages-profiles.json:4-15` | Cloudflare `conduit-market` / `conduit-merchant` ← `templates/*/dist` | new | operator | check (see D12) |

## 4. scripts

| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |
| --- | --- | --- | --- | --- | --- |
| Source-URL fallback | `scripts/vite/build_info.ts:60-69` | https://github.com/Conduit-BTC/conduit-mono | new | conduit-overlay | `VITE_SOURCE_URL` only, no fallback |
| Contributors source | `scripts/vite/repository_contributors.ts:6-13` (+ `.generated.json`) | Conduit-BTC/conduit-mono, 15 s, 50 / 100 per page, 14 d | new | conduit-overlay | overlay supplies the repo |
| Template brand allowlist | `scripts/templates/template_project.ts:125-147` | allows `relay.conduit.market` ("owner ruling 2") and the retired relay | new | conduit-overlay | drop both after C2 |
| Conduit app map | `scripts/conduit/make_apps.ts:33-35` | market ← shop + conduit/shop, merchant ← sell + conduit/sell | new | conduit-overlay | (in place) |
| NIP-89 publish helper text | `scripts/publish_nip89_handlers.ts:26,35` | "Conduit" wording | new | conduit-overlay | (wording only) |
| Build profile env | `scripts/vite/deployment_profile.ts:176` | `CONDUIT_DEPLOYMENT_PROFILE` | new | operator | (env, exists) |
| Vite plugin / attribute names | `scripts/vite/theme_bootstrap.ts:6,13`; `about_metadata.ts:19`; `figma/mcp_client.ts:55` | `conduit-*` ids | new | wire/fixed | — |
| Dev tools | `scripts/dev/seed_products.ts:68-144`; `relay_bun.ts:60`; `check_products.ts:23`; `measure_checkout_startup_bundle.ts:6-7`; `generate-merchant-places.ts:135` | unsplash images, NIP-42 10 min, example relay, 512 chunks / 128 MiB, GeoNames | new | wire/fixed | — |

## 5. Issue #80

### 5a. Fiat underpayment tolerance (10 %)

Defined once: `packages/core/src/protocol/orders/order-price-binding.ts:16`
(`FIAT_ORDER_QUOTE_RATE_TOLERANCE = 0.1`), applied at `:105-110`
(`floor = max(1, ceil(listed.sats × (1 − 0.1)))`, fiat lines only; sats
lines need the exact listed sats). Every use goes through two functions:

- `getOrderItemPriceBindingError` (`:66-112`)
  - `engine/merchant/merchant-order-acceptance.ts:319` in `acceptMerchantOrder`
    (`:218`), reached from: manual accept `engine/merchant/fulfilment/order-actions.ts:93,496`
    (`acceptMerchantOrderOnDevice` `:387`), and the **automatic paid check**
    `engine/merchant/merchant-payment-verification.ts:39-67`
    (`acceptMerchantOrderForWalletPayment`) driven by
    `react/useMerchantPaymentAutomation.tsx:309`.
- `suggestOrderInvoiceAmountSats` (`:141-167`)
  - `react/useMerchantInvoiceForm.ts:121` (invoice suggestion,
    `fiatQuoteAccepted`) and `:141` (buyer-quote consent check,
    `buyerQuoteAccepted`).
- Exported for apps through `internal.ts:357-358`. No shop-side use: the
  shop never applies or shows the tolerance today, so "the shop's setting
  governs its own display" has no current site.

All three sites run in the seller app, so the setting is the seller app's
(`sell.config.ts`). The engine call sites read nothing from `config` today;
C1 has to pass the value from engine into the protocol function as an
argument (design rule: protocol never reads config).

### 5b. Exchange-rate freshness (5 minutes)

Root: `protocol/pricing/index.ts:3` (`DEFAULT_PRICING_RATE_MAX_AGE_MS`),
default argument of `isPricingRateQuoteFresh` (`:411-420`; `source: "env"`
rates never go stale).

| Site | Path:line | Use |
| --- | --- | --- |
| Checkout alias | `protocol/checkout/checkout-payment.ts:25` | `CHECKOUT_QUOTE_MAX_AGE_MS = DEFAULT_…` |
| Stale-at time | `checkout-payment.ts:95-103` → `react/useCheckoutPricingPreview.ts:25` | when the checkout price turns stale |
| Pay-now pricing intent | `checkout-payment.ts:239,303` (`buildCheckoutPricingIntent`) | refuses "Refresh price conversion before paying." |
| Seller price binding | `protocol/orders/order-price-binding.ts:3,31-39` | a rate older than the checkout max age counts as no rate (acceptance, auto-confirm, invoice suggestion) |
| Display pricing | `protocol/pricing/index.ts:945-948,1019-1022,1082-1085,1268` | `options.maxRateAgeMs ?? DEFAULT_…`; no caller passes it |
| Rate query | `platform-web/rates/btc-usd-rate.ts:20-21` → `react/useBtcUsdRate.ts:51,56` | staleTime = max age; **refresh every 4 min** |
| UI | `packages/ui/src/components/InvoicePayment.tsx:62`; `ProjectTip.tsx:85,93` | stale boundary |
| Templates | `templates/shop/src/components/MarketProjectTip.tsx:118`; `templates/sell/src/components/MerchantProjectTip.tsx:106` | default argument |

Coupling: the 4-minute refresh must stay below the max age. The design's
lower bound of 30 s would leave quotes stale for most of each refresh
period unless the refresh interval is derived from the setting. Note the
seller's checks use the same age: a shop and seller app with different
values disagree on fiat orders (the seller's wins at acceptance).

### 5c. Low-stock buffer and stock checks

Low-stock threshold today: only `templates/sell/src/lib/productStock.ts:3,17`
(5; warning label when `stock <= 5`, i.e. "5 left" warns). Used by
`templates/sell/src/routes/products.tsx:196`. Nothing in core or the shop.
Semantics differ from issue #80 ("leave fewer units than the buffer" is
`stock − qty < buffer`); C1 must pick one.

Stock checks (all "quantity > stock blocks", no buffer):

| Side | Path:line | Check |
| --- | --- | --- |
| Shop, add to cart | `protocol/cart/cart-model.ts:189-208` (`getProductAddAvailability`) | remaining = stock − in cart |
| Shop, cart writes | `engine/shop/cart-repository.ts:100-114,144-155,196-198`; `platform-web/storage-dexie/shopping-cart-repository.ts:830-834` | quantity + requested > stock |
| Shop, availability | `protocol/cart/cart-model.ts:296-320` (`sold_out` / `insufficient_stock`); `react/useCartReadiness.ts:209-268`; messages `protocol/cart/cart-availability-messages.ts:33-46` | |
| Shop, checkout re-read | `engine/shop/checkout-authorization.ts:86-95`; `engine/shop/checkout-session/authorization.ts:33-76` (`assertCheckoutItemsAvailable`) | fresh stock must cover each line |
| Shop, checkout link import | `engine/shop/checkout-intent-import.ts:78-79` | |
| Seller, acceptance | `platform-web/storage-dexie/merchant-inventory.ts:404,491` | "Insufficient ordinary stock" refuses |
| Existing order-first fallback pattern | `engine/shop/checkout-authorization.ts:117-120` | unverifiable shipping → order-first ("the safe fallback"); a low-stock switch can reuse it |

What the shop can know about a seller's payment automation today: **nothing
signed.**

- Listing (kind 30402): no payment or automation tag
  (`protocol/catalog/product-event.ts` reads `type`, `visibility`, `spec`,
  `shipping_option`, `weight`, `dim`, `stock`, price). The seller app's
  `client` tag (NIP-89) names which app wrote the listing, not whether its
  wallet is connected.
- NIP-89 handler (kind 31990): one per app, published by the operator's key
  (`scripts/publish_nip89_handlers.ts`, `protocol/kernel/nip89.ts`), not
  per seller.
- Profile (kind 0): only `lud16`. `protocol/checkout/merchant-readiness.ts:47-60`
  makes a public Lightning address mean `direct_payment`; its comment says
  "NWC is private invoice automation and does not make a merchant publicly
  direct-payment eligible by itself". The seller's NWC state lives only in
  the seller's browser (`conduit:merchant:nwc_uri`, wallet storage) and
  `engine/merchant/merchant-readiness.ts:137-141`.

So the "switch to Send order for sellers without automation" rule needs a
new signed signal (a listing tag or a seller-signed replaceable event); or
C1 applies the buffer to every seller, or treats "no Lightning address" as
"no automation". That choice is the C1 design note's.

## 6. Divergences and bugs

Gist §6, re-checked:

1. **Blossom server** — confirmed, and worse: core hardcodes
   `blossom.nostr.build` (`product-image-plan.ts:10`); `.env.example:37`
   documents `VITE_BLOSSOM_SERVER_URL=https://blossom.conduit.market`, which
   is typed in both `vite-env.d.ts:13` but read nowhere.
2. **Guest contact** — changed. The shop requires an email always and a
   phone only with `checkout.guest.requirePhone`
   (`protocol/checkout/checkout-validation.ts:198-212`); the order wire
   schema accepts email or phone (`protocol/orders/order-schema.ts:38-39`),
   which is right for orders from other clients. Gist's "app demands both"
   is no longer true.
3. **Default catalog source** — resolved: core default is now `"combined"`
   (`config.ts:757`), same as both shop configs.
4. **`Math.random()` product id suffix** — confirmed,
   `templates/sell/src/routes/products.tsx:317-318`.
5. **Order message `maxLength={2000}`** — confirmed at
   `templates/sell/src/routes/orders.tsx:1556` (the shipping note). Core has
   no named constant to reference: `order-schema.ts` repeats `.max(2000)`.
6. **Page-size duplication** — corrected: template `PRODUCT_PAGE_SIZE`
   (products) and core `MERCHANT_PAGE_SIZE` (sellers) are two lists that
   happen to share 12. Both belong under `browse.pageSizes`.
7. **Legal content** — changed: templates now ship placeholders and the
   template generator strips the legal kit
   (`scripts/templates/template_project.ts:98-105`); only `conduit/*` routes
   import it. It still lives in `packages/ui` (C4 moves it).

New:

- **D1. Templates run on Conduit's relays.** `templates/*/src/env.ts` use
  `configureConduitApp`, so registry, backplane and zap relays are Conduit's
  (`config.ts:1284-1296`) and the monorepo template falls back to
  relay.conduit.market. `.env.example:9-12` says a template app "has no
  fallback": true only for the standalone build check
  (`templates/*/standalone/vite.config.ts:11-14`), not for the other relays.
- **D2. Pairing relays ignore config.** `react/AuthContext.tsx:182-185`
  pairs over relay.powr.build + the first two canonical relays, whatever the
  app configured (also under E2E relay isolation).
- **D3. UI reads canonical relays.** `RelaySettingsPanel.tsx:2206-2213`
  labels "Secondary relay" by operator `"ditto"` and takes notes from
  `CANONICAL_APP_RELAY_DEFINITIONS`, not `config.appRelayDefinitions`.
- **D4. Compatibility validation reads canonical relays.**
  `order-relay-delivery.ts:46-49` uses `CANONICAL_APP_BACKPLANE_RELAYS`
  directly; Conduit history in shared core.
- **D5. Wrong repository default.** `scripts/vite/build_info.ts:68` and
  `repository_contributors.ts:7-8` name `Conduit-BTC/conduit-mono` (old repo;
  templates' bug-report links and About page inherit it).
- **D6. Rate refresh vs max age.** 4 min refresh (`btc-usd-rate.ts:21`)
  is tied to the 5 min max age only by value; see §5b.
- **D7. Quantity caps as literals.** 99 per line / 100 per cart in
  `shopping-cart-repository.ts:830,834` and `engine/shop/checkout-intent.ts:48`
  duplicate `CHECKOUT_INTENT_MAX_UNITS`.
- **D8. Duplicated constants.** NWC connect timeouts
  (`nwc.ts:130`, `buyer-nwc-session.ts:132`); invoice expiry 1 h
  (`order-payment-service.ts:179`, `merchant-order-phase.ts:204`); 350 ms
  settle (`search-policy.ts:1`, `useProfileSearch.ts:20`); zap note 280
  (`checkout-payment.ts:409`, `checkout.tsx:1723`); tip minimum in code and
  message (`project-tip-authorization.ts:3,12`); 4 000 message length
  (`commerce-message-codec.ts:106`, `CommerceInboxRecovery.tsx:257`).
- **D9. Core root exports Conduit relays.** `index.ts:847` exports
  `CANONICAL_APP_RELAY_DEFINITIONS` (public API; removing it is a root-API
  change for C2).
- **D10. Brand check allows the Conduit relay.**
  `template_project.ts:129` permits `relay.conduit.market` in generated
  templates ("owner ruling 2"), which conflicts with the design's goal 4
  (neutral defaults). Needs an owner decision before C2.
- **D11. Role names fixed in core.** "`<name>` Market" /
  "`<name>` Merchant Portal" (`nip89-app-identity.ts:43-45`) are written into
  client tags and order notices, and the seller app matches notices by them.
- **D12. Deploy map points at templates.** `deploy/pages-profiles.json:4-15`
  maps the Cloudflare projects `conduit-market` / `conduit-merchant` to
  `templates/*/dist`, while Conduit's apps build to `apps/*/dist`
  (`scripts/conduit/build_apps.ts`). Check which output is deployed.
- **D13. Locale.** "en-US" is hardcoded in 19 formatting sites across core,
  ui and templates.
- **D14. Low-stock semantics.** Seller warning is `stock ≤ 5`; issue #80's
  rule is "would leave fewer than the buffer" (§5c).
