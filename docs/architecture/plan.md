# core-commerce plan

How the code in `bitkarrot/core-commerce` moves to the shape described in the
[blueprint](blueprint.md).

Last updated 2026-11-22.

## Goal

A commerce core that is published as a versioned package, and a template on
top of it, so that the business owner can change business rules and UI/UX, or
have a coding assistant build a new storefront or merchant app, without
touching core.

Done means: a person with no knowledge of core can ask an assistant for a
storefront with different branding, a different checkout policy and a custom
feed, and get a working app with core unchanged.

## Decisions made

| Decision           | Detail                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Starting point     | Delete forward from conduit-mono `main` (Nov 17, 2026). The alternative, rolling back to Aug 21, is parked on `rollback-aug21` and not being developed. |
| Removed for good   | Spark wallet, event markets, Quantum Router, address gateway and other Cloudflare Workers, live presence, supplier revenue splits, NDK                  |
| Nostr library      | `nostr-tools`                                                                                                                                           |
| Payments           | Lightning invoices, NWC, WebLN. No built-in wallet.                                                                                                     |
| Existing user data | Does not need to carry over                                                                                                                             |
| Package layout     | One `core` package layered by folder; a shared `ui` package that holds components only                                                                  |
| Where logic goes   | Invariants and mechanisms in core; policy choices in app config or app-supplied functions; presentation in apps                                         |
| Custom feeds       | App-side, through a `CatalogSource` interface defined by core. The feed service says who and in what order; core verifies the listings.                 |
| Relays             | Two app relays (`relay.conduit.market`, `relay.ditto.pub`), as left by the November reductions                                                          |

## Branches

| Branch           | Purpose                                                              |
| ---------------- | -------------------------------------------------------------------- |
| `main`           | Untouched conduit-mono baseline                                      |
| `delete-forward` | Working code with the removals done. Stays stable and runnable.      |
| `restructure`    | Cut from `delete-forward`. All moves in phases 3 onward happen here. |
| `rollback-aug21` | Reference only                                                       |

## Working rules

- Every step leaves the repo green: typecheck in all packages, lint, unit
  tests, cycle check, relay check, and both app builds.
- Moves and logic changes are separate commits. A commit that moves files
  changes no behaviour.
- Money paths (checkout, order payment, order acceptance, invoicing) are
  ported, not redesigned, and each change to them is reviewed before merge.
- Nothing publishes test data to a public relay. Local tests use the
  single-relay isolation mode.

## Phases

### 0. Baseline and removal — done

- Copied conduit-mono into `core-commerce` with history.
- Removed Spark, event markets, Quantum Router, the address gateway and Pages
  functions, live presence, supplier revenue splits and NDK.
- Removed code those removals left unreachable; renamed what still carried old
  feature names.
- Moved two helpers the market app had to copy (shipping-cost allocation,
  catalog seller resolution) back into core.
- Result at `7a00d988`: about 210k lines of TypeScript, down from 341k. All
  packages typecheck and lint clean, 233 unit tests and 9 browser tests pass,
  both apps build, every route renders.

### 1. Prove it still sells — in progress

- [ ] Local run: merchant publishes a product, buyer places an order, merchant
      accepts, both exchange messages. Local relay, mock Lightning.
- [ ] Real payment: one low-priced product on `relay.conduit.market`, paid
      from an NWC wallet, then deleted. Needs the wallet.
- [ ] Fix whatever these turn up before restructuring starts on money paths.

### 2. Map — in progress

- [ ] Every file in core, `ui` and the apps assigned a blueprint destination
      and a tier (invariant, policy, presentation).
- [ ] List of business policies that are hard-coded today, with how an app
      would set each.
- [ ] Owner review of the policy list before phase 7.

### 3. Mechanical moves inside core

- Create the blueprint folders in `packages/core/src`.
- Move files that are already cleanly one layer. No logic changes.
- Add the boundary check to CI in report-only mode, then enforce it folder by
  folder as each becomes clean.
- Move `scripts/ci` checks to `tools/`.

### 4. Split mixed files

- Files that mix pure rules with storage or relay calls are split: rules to
  `protocol/`, I/O to `platform-web/` or `engine/`.
- Largest first: `commerce.ts`, `relay-publish.ts`, `relay-reader.ts`,
  `schemas/index.ts`, `db/index.ts`.
- Reset the database schema to version 1 as part of the `db` split.

### 5. Empty the logic out of `ui`

- Business logic in `ui` components (the wallet screen, relay settings, media
  server settings) moves behind hooks in core's `react/`.
- `ui` ends with no imports of storage, relay or wallet code, and the boundary
  check enforces it.

### 6. Move app `lib/` into core

- `apps/market/src/lib` and `apps/merchant/src/lib` move to `engine/shop` and
  `engine/merchant`.
- Logic that exists in parallel in both apps is merged into one
  implementation.
- Lower-risk areas first: catalog and browse, cart, shipping settings, product
  editing. Order payment last.

### 7. Lift workflows out of the big screens — needs owner review first

- Checkout, order payment and order acceptance become headless workflows in
  `engine/` (`machine.ts` plus `effects.ts`).
- `checkout.tsx` and the two `orders.tsx` files shrink to screens that render
  workflow state.
- This is the highest-risk phase. Each workflow gets a scenario test before
  the screen is switched over, and the real-payment test from phase 1 is
  repeated after.

### 8. Policy surface

- Replace environment reads and hard-coded choices in core with one typed
  config object.
- Add the `CatalogSource` interface; turn today's three catalog modes into
  built-in sources; build one REST-backed web-of-trust source in the market
  app as the worked example.
- Add `ShippingRateRule` if the policy review asks for it.

### 9. Public API and publishing

- `createConduitClient(config)` as the single entry point; remove
  module-level singletons as areas move behind it.
- `react/` provider and hooks over the client.
- API snapshot check on `sdk` and `react`.
- Build and publish `@conduit/core`; switch the first-party apps to consume
  the built package.
- `testing/`: fakes for every port, an in-memory relay, and a
  buyer-plus-merchant scenario harness.

### 10. Templates

- `templates/shop` and `templates/sell` on the published core, with their own
  components.
- `AGENTS.md` for each: what is available, how to make each kind of change,
  what must not be done.
- A scenario test an assistant can run.
- Acceptance test: an assistant builds a re-branded storefront with a changed
  checkout policy and a custom feed, with no change to core.

## Order and dependencies

Phases 3 to 6 are mostly mechanical and can proceed without waiting. Phase 7
waits on phase 1 passing and on the owner's review of the map. Phase 8 can
start once the config-related files have moved in phase 4. Phases 9 and 10
depend on 7 and 8.

## Open items

- The NWC wallet for the real-payment test.
- Owner review of the policy list from the map.
- Whether to reduce the app relays to `relay.conduit.market` alone, and
  whether the public zap-receipt relays and the Clave signer relay stay.
- The REST contract for the web-of-trust feed: what the endpoint takes and
  returns, and who hosts it.
- npm scope and name for the published core.
