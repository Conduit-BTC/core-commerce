# Threat model: Conduit-BTC/core-commerce

## System overview and trust boundaries

Nostr commerce on Lightning. Shoppers browse signed listings, order over encrypted Nostr messages and pay over Lightning. Sellers publish products and handle orders, invoices, shipping and messages. **Live on mainnet with real users and funds** (user, 2026-11-29). The `preview` and `production` profiles in `deploy/pages-profiles.json` set `lightningNetwork: mainnet`. The apps are static SPAs (Vite/React). Since the inversion (merged 2026-12-01, #68) the shop and seller app are templates (`templates/shop`, `templates/sell`) that third parties generate and deploy; Conduit's own apps are those templates plus the `conduit/` overlay, generated on demand (`bun run conduit:build`). This repository does not deploy from CI (the Pages manifest check is off since #56); how Conduit's own Cloudflare Pages projects are deployed is configured outside this repository, and `deploy/pages-profiles.json` names no Pages project (owner decision D16, 2026-12-02). This repository has no server code. Telemetry and the PostHog proxy are retired (`docs/knowledge/telemetry-retirement.md`).

Trust boundaries:

- Browser app ↔ Nostr relays: all relay data is untrusted until its signature and author are verified.
- Browser app ↔ signer: local nsec, NIP-07 extension or NIP-46 remote signer.
- Browser app ↔ wallet: NWC, WebLN or Lightning address/LNURL.
- Browser app ↔ third-party HTTP: Blossom media, NIP-05, BTC/USD rate providers, Brainstorm trust signals, `VITE_CACHE_API_URL`.
- Repository ↔ CI and template consumers: GitHub Actions, dependencies, and the generated shop and seller projects that third parties deploy.

Out of this scan: `Conduit-BTC/conduit-relay` (the relay, cache and search backend). The user chose to scan core-commerce only. No infrastructure-as-code exists; CI (`.github/workflows/ci.yml`) builds and tests but does not deploy.

## Components

| Component            | Code                                                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Shop                 | `templates/shop` (Conduit's app: plus `conduit/shop`)                                                                                          |
| Seller App           | `templates/sell` (Conduit's app: plus `conduit/sell`)                                                                                          |
| Core Commerce        | `packages/core/src/protocol`, `packages/core/src/engine`, `packages/core/src/react` (orders, checkout, payments, catalog, shipping, messaging) |
| Signers & Secrets    | `packages/core/src/platform-web/signers`, `packages/core/src/wallets`, `platform-web/storage-dexie/wallet-storage.ts`                          |
| Relay & Network IO   | `packages/core/src/platform-web/relay`, `platform-web/media`, `platform-web/rates`, `protocol/network`                                         |
| UI Kit               | `packages/ui`                                                                                                                                  |
| Templates            | `templates/`, `scripts/templates`                                                                                                              |
| Build & Supply Chain | `.github/workflows`, `package.json`, `bun.lock`, `scripts/ci`, `deploy/`                                                                       |

## Entry points and who can reach them

- Any relay event the apps read: listings, profiles, relay lists (NIP-65), inbox declarations, order messages (NIP-17 gift wraps, legacy NIP-04), shipping options, deletions and zaps. **Anyone with a Nostr key** can publish them, and any relay can serve or forge them.
- URL routes and query parameters of the SPAs (e.g. `/store`, `/u`, `$identityRef`, checkout intent import, referral parameters): anyone on the internet.
- Wallet responses (NWC, WebLN, LNURL callbacks): the wallet or LNURL server.
- Third-party HTTP responses: Blossom, NIP-05, rate providers, Brainstorm.
- Pull requests and dependencies: supply-chain attackers.

## Assets and sensitivity

1. **Funds**: Lightning payments, invoices, preimages, NWC spending authority. Critical, live mainnet.
2. **Signing keys**: the local nsec (`signers/local-key`, IndexedDB `conduit-local-key`) and NIP-46 pairing material (`remote-signer-vault.ts`). Critical.
3. **NWC URIs**: wallet connection secrets (`wallet-storage.ts`). Critical.
4. **Order integrity**: paid or unpaid state, stock reservations, prices bound to signed products.
5. **Buyer PII**: shipping addresses and order messages, which must stay encrypted to the merchant.
6. **Template output**: code third parties deploy as their own shops. Same priority as the apps (user).

## Attacker profiles that matter (all confirmed in scope by the user)

- **Malicious buyer**: fake payment proofs, claiming paid without a valid preimage, order or stock abuse, replayed messages.
- **Malicious merchant**: phishing listings, invoice substitution, XSS or URL injection through listing, profile or message content.
- **Hostile or compromised relay**: forged, replayed or withheld events, replaceable-event rollback, relay hints that steer browsers to private-network addresses.
- **Malicious web content or browser extensions** targeting the stored nsec or NWC secret, including via XSS, the clipboard, or logs and bug reports (`bug-report.ts`).
- **Supply chain**: dependencies, GitHub Actions, template generator output.

## Existing controls

- Event signature verification: `protocol/kernel/signed-event.ts` (`isValidSignedPublicNostrEvent`), `verified-event-table.ts`, `platform-web/relay/public-event-verification.ts`, `verify-worker.ts`, `replaceable-safety.ts`.
- Network target safety: `protocol/network/network-target-safety.ts` (`normalizePublicHttpsUrl`, `normalizePublicWebSocketUrl`, `normalizePublicMediaUrl`, `isPublicNetworkHostname`). Blocks private and special-use IPv4 addresses and hostnames.
- Invoice parsing and payment-hash handling: `protocol/checkout/lightning-invoice.ts` (BOLT11 `p` tag, sha256 with `@noble/hashes`).
- Ambiguous-payment handling that blocks automatic retries (`payment-rails.ts`, per `money-path-findings.md`).
- The local key record is kept internal to `local-key/storage.ts` and is not exposed through barrels.
- CI: `bun audit --audit-level=high` with an explicit ignore list, OSV PR scan, `check_telemetry_policy.ts`, Actions with `persist-credentials: false` and `permissions: contents: read`.
- No `dangerouslySetInnerHTML`, `eval` or `new Function` in app, core or ui source (grep, 2026-11-29).

## Security invariants

- **Event authenticity (CWE-345, CWE-347).** Every relay event that affects state (orders, payments, stock, listings, deletions, relay lists, inbox declarations) is checked with `isValidSignedPublicNostrEvent` and its `pubkey` is matched to the expected party (merchant for listings and invoices, buyer for orders). The safe pattern checks the signature of a stored copy. The unsafe pattern relies on object-identity WeakSet "verified" markers on records read back from Dexie (the deleted-product bug in `money-path-findings.md`).
- **Payment proof (CWE-345, CWE-841).** An order is paid only when a preimage hashes (sha256) to the payment hash of the invoice bound to that order, or the merchant's own wallet confirms receipt. The merchant can also confirm payment by hand (`order-payment-release.ts`), which publishes a paid status with `merchant_confirmation` evidence. `isMerchantOrderPaid` counts only the paid flag or a paid status, never a shipping update. A shipping update, receipt string, zap id or buyer claim alone is never proof. `money-path-findings.md` documents earlier gaps in `order-lifecycle.ts` (`patchOrderLifecycle`, `claimExternalOrderPaymentProof`, the conclusive-proof checks). The user wants any that remain reported at full severity.
- **Price and stock binding (CWE-840).** Checkout prices and stock come from the freshly fetched, signed merchant listing, not from cart storage or URL input. In the shop, `checkout-authorization.ts` rebuilds cart lines from fresh listings, returns `changed` when the commerce fingerprint differs, and accepts a stock change only while fresh stock covers every line. On the seller side, acceptance binds every order line to the signed listing price (`protocol/orders/order-price-binding.ts`, from #59 via #61; tightened in #72): a line below the listing (for a fiat-priced listing: a sats quote more than 10% below the current conversion of the signed fiat price, to allow for exchange-rate movement since checkout; the fiat source price itself must not be below the listing), a total below its lines plus shipping, or a fiat line without a current rate is refused, and the invoice amount is filled in only for a bound order. Only "Confirm payment" can accept a lower price, after a warning. Remaining gap: the order's shipping cost is the buyer's figure (`known-issues.md`).
- **No double payment (CWE-362).** An attempt whose invoice reached the rail without a classified result is `ambiguous` and blocks automatic retries. Lifecycle writes run in transactions.
- **XSS and URL injection (CWE-79, CWE-601).** Untrusted Nostr content renders only as React text. URLs from events (images, websites, links) pass through `normalizePublicHttpsUrl`/`normalizePublicMediaUrl` before reaching `href`/`src`, so `javascript:` and `data:` cannot appear. `dangerouslySetInnerHTML` and markdown-to-HTML without sanitizing are not allowed. Gap: the apps' `index.html` and Pages output set no CSP (`_headers` not found).
- **Browser-side SSRF / private network access (CWE-918).** Relay URLs, inbox relays, LNURL, Blossom and NIP-05 targets from untrusted events pass through `network-target-safety.ts` before the browser connects. Escape hatches: the local-relay dev mode and env overrides (`VITE_*_RELAY_URL*`). The inbox list to a private address (`known-issues.md`, triage item 1) is fixed (2026-11-23).
- **Secret handling (CWE-312, CWE-532, CWE-200).** The nsec, NIP-46 secrets and NWC URIs never reach logs, `bug-report.ts` payloads, URLs, relay events, clipboard (beyond explicit user export via `local-key-clipboard.ts`) or third-party origins. Only `getNwcUriFingerprint` values are used for matching or display. Gap: neither is encrypted at rest. `local-key/storage.ts` writes the decoded nsec bytes and `wallet-storage.ts` writes the spend-capable NWC URI to IndexedDB as plaintext, so any script that runs on the app origin can read them.
- **Private messaging (CWE-311).** Order messages and addresses use NIP-17/NIP-44 to the merchant's declared inbox. NIP-04 fallback (`dmCompatibilityOrderRoutingEnabled`) is off in production.
- **Supply chain (CWE-829, CWE-1357).** Only `actions/setup-node` is pinned by commit SHA. `actions/checkout@v7.0.1`, `oven-sh/setup-bun@v2` and the reusable `google/osv-scanner-action` workflows (`@v2.7.1`) are tag-pinned. Installs use `--frozen-lockfile`. Template generators copy only intended files and no secrets or `.env` into generated projects.

## Out of scope / accepted risk

- `Conduit-BTC/conduit-relay` and private infrastructure (user: scan core-commerce only).
- Nothing else is accepted risk. Known defects in `docs/architecture/known-issues.md` and `money-path-findings.md` keep the scanner's severity (user).

## Open questions

- Is a CSP or other security headers set outside this repository (Cloudflare Pages project settings)?
