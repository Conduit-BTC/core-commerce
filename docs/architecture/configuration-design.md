# Configuration design (issue #80 and the hardcoded-values audit)

Status: agreed 2026-12-02; first pass done 2026-12-03: C0 (#90), C1 (#92),
C2 (#94), C3 (#95), C4 (#91), C5 (#96); every key is listed in the generated
[`docs/CONFIGURATION.md`](../CONFIGURATION.md). Skipped, with the reasons in
the PRs: `listing.requireImage`, `messages.maxLength` and the checkout-link
byte limits (#95); the audit's tuning rows that would need values threaded
through protocol or many files (#96). The audit behind it is
[`configuration-audit.md`](configuration-audit.md).

## Goals

- Nothing Conduit-specific is hardcoded in `@conduit/core` or `@conduit/ui`:
  Conduit's relays, hosts, keys, endpoints, legal text and wording come from
  the `conduit/` overlay's config, like any other store's.
- Every business decision a store or integrator could reasonably make is a
  typed, documented, validated config key with a sensible neutral default.
- Safety and protocol bounds stay fixed in core, in one place, as ceilings:
  config may lower them, never raise them.
- One way to configure: `defineConduitConfig` (core) and a small `brand`
  object (ui). No new mechanism.

## What exists (keep)

- `defineConduitConfig(input)` → `configure(config)`, read only inside
  functions (never at import time; a test enforces it).
- `protocol/` never reads config: it takes values as arguments. `engine/`
  reads `config` and passes values down. Keep this: new keys follow the
  same path.
- Three sources, one merge in each app's `src/env.ts`:
  - **store settings** — `shop.config.ts` / `sell.config.ts`, the file a
    store owner edits (`app`, `catalog`, `checkout`, `tips` today);
  - **deploy environment** — `VITE_*` (relays, Lightning network, cache API,
    NIP-89 keys, e2e relay);
  - **integrator input** — the rest of `ConduitConfigInput`.

## Placement rule

| Who changes it    | Where                                            | Examples                                                                                  |
| ----------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Store owner       | `*.config.ts` settings groups                    | underpayment tolerance, low-stock buffer, tips presets, shipping countries, listing rules |
| Deploy operator   | `VITE_*` env → `network`, endpoints              | relays, rate sources, media server, trust provider                                        |
| Integrator (rare) | `advanced.*` in `ConduitConfigInput`             | timeouts, cache TTLs, relay fan-out, page sizes                                           |
| Nobody            | `protocol/limits.ts` ceilings (+ wire constants) | event kinds, parser bounds, payment leases, `MAX_STOCK`, password minimum                 |

## Design

1. **Defaults in one module.** `packages/core/src/config-defaults.ts` holds
   every default as one frozen object; each key's doc comment names its
   default, unit and allowed range. `defineConduitConfig` deep-merges input
   over it. A test checks every key is documented in `docs/CONFIGURATION.md`
   (generated table, checked in CI like the API snapshot).
2. **Validation at startup.** `defineConduitConfig` validates with zod and
   throws one error listing every bad key ("checkout.underpaymentTolerancePercent
   must be between 0 and 10"). No silent clamping.
3. **Ceilings.** `protocol/limits.ts` collects the invariant bounds
   (currently spread over parsers and schemas) with comments saying why each
   is fixed. Config keys that may lower a bound (message length, attachment
   size, listing images, profile field lengths) are validated `<= ceiling`.
4. **Neutral defaults, Conduit in the overlay.** (Owner, 2026-12-02: core
   names no relay; the templates' config names `relay.conduit.market` as
   their default relay, in plain sight and editable; Conduit's full relay
   registry lives in the `conduit/` overlay.) Core's defaults name no
   Conduit relay, host, key, endpoint or provider. Where a working default
   needs a service (relays, rate sources, media server), the _templates'_
   config files carry neutral, documented public choices, and
   `conduit/*.config.ts` carries Conduit's. `CANONICAL_*` relay constants,
   `RETIRED_CONDUIT_RELAY_URL`, the brainstorm.world trust endpoint, Conduit
   NIP-89 d-tags, `shop/sell.conduit.market` hosts and the bug-report URL
   move to the overlay (or are deleted when only history needs them, with a
   compatibility read where stored data names them).
5. **Injected services, not URLs, where behaviour differs.** Rate sources,
   the trust provider and the media server are small interfaces
   (`RateSource`, `TrustProvider`, `MediaServer`) with the current
   implementations shipped as named presets the config selects
   (`pricing.rateSources: ["mempool", "coinbase", …]`).
6. **UI brand.** `packages/ui` gets a `BrandProvider` (or props where only
   one component needs a value): app name in shared copy, onboarding URL,
   external wallet links, checkout loading lines, theme storage key and
   names, about-page labels. Legal page _content_ moves out of `ui` into the
   template layer (templates ship a neutral placeholder; Conduit's text and
   versions live in `conduit/`).
7. **Keys stay small.** A value becomes a key only if a store or integrator
   has a reason to change it; tuning values go under `advanced.*` with the
   current values as defaults. Storage keys, schema versions, event kinds
   and NIP formats are not config.

## Issue #80 (first, money path)

- `checkout.underpaymentTolerancePercent` (store setting; default 10, range
  0–10): the fiat allowance used by acceptance, the automatic paid check and
  invoice suggestions (`order-price-binding.ts`). The seller app's setting
  governs the seller's checks; the shop's governs its own display.
- `pricing.rateMaxAgeMs` (store setting; default 5 min, range 30 s–60 min):
  the checkout quote freshness (`CHECKOUT_QUOTE_MAX_AGE_MS`,
  `isPricingRateQuoteFresh`) and the display freshness.
- `inventory.lowStockBuffer` (store setting; default 5, range 0–`MAX_STOCK`):
  drives the seller's low-stock warning, and at checkout, when a purchase
  would leave fewer units than the buffer for a seller without automatic
  payment confirmation, checkout switches to "Send order" (order first).
  The shop cannot see a seller's payment automation today (no signed
  signal on listings, profiles or NIP-89; see the audit), so the owner
  chose (2026-12-02): the buffer is a shop setting,
  `inventory.lowStockBuffer` (default 0 = off), applied to every seller;
  the seller app's warning has its own `inventory.lowStockWarning`
  (default 5). A per-seller signal can come later.
- Also in C1 (money path): an order's shipping cost is no longer the
  buyer's own figure in the seller's checks; it must come from the seller's
  signed shipping policy, or the seller confirms it by hand.

## Phases (one PR each, off `main`, order runs on a local relay)

- **C0 Audit confirmation.** A read-only agent re-audits current `main`
  against the gist: complete inventory with file:line, value, tier
  (owner/operator/integrator/ceiling/Conduit-overlay), and corrections. Saved
  as `docs/architecture/configuration-audit.md`.
- **C1 Issue #80.** The three settings above, validated, documented, tested
  (fail-before), wired through engine to protocol arguments.
- **C2 Conduit out of core.** Relays, endpoints, hosts, keys, trust
  provider, media server (resolves the Blossom divergence), bug-report URL,
  NIP-89 tags → overlay; neutral template defaults; `config-defaults.ts`
  and startup validation land here.
- **C3 Store-owner policy keys.** Tips presets/minimum, listing rules
  (currencies subset, tags, variations, image requirement), shipping
  (blocked and strict-address countries), checkout limits, guest contact
  (fixes the email-or-phone disagreement), browse page sizes (one source),
  search and profile limits (≤ ceilings), messages; plus the audit's bugs
  (`Math.random` product id suffix, the literal `maxLength={2000}`).
- **C4 UI brand.** `BrandProvider`, legal content to the template layer,
  Conduit wording out of shared copy.
- **C5 Advanced and ceilings.** `advanced.*` tuning group, `protocol/limits.ts`,
  generated `docs/CONFIGURATION.md` with the CI check.

Root API: new config types and `defineConduitConfig` keys mostly extend
existing types; any new root names are listed in each PR for approval
(the 608 freeze is lifted only per PR).

## Package

`@conduit/core` is published as `@conduit-markets/core` (the owner's npm
org), MIT; the first release is 0.1.0 under the `next` tag, after C1-C5.
The workspace is renamed `@conduit-markets/*` in the packaging PR.
`@conduit-markets/ui` stays copied into the templates for 0.1.0.
