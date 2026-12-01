# core-commerce plan

How the code in `Conduit-BTC/core-commerce` moves to the shape described in the
[blueprint](blueprint.md).

Last updated 2026-11-23.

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
- Nothing publishes test data to a public relay, with no exceptions. Tests
  use the single-relay isolation mode.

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

- [x] Local run: merchant publishes a product, buyer places an order, merchant
      accepts, both exchange messages. Local relay, mock Lightning.
- [x] Real payment: the same flow on the local relay with real Lightning, paid
      from an NWC wallet. Commerce events stay on the controlled relay; only
      the wallet's own NWC relay and the Lightning address lookup leave the
      machine. No listing is published to a public relay: a deletion event
      does not erase the original from relays, so "publish, pay, delete" is
      not a safe procedure. A public-relay test, if ever wanted, needs its own
      written procedure with dedicated accounts and clearly labelled listings.
- [ ] Fix whatever these turn up before restructuring starts on money paths.

### 2. Map — in progress

- [ ] Every file in core, `ui` and the apps assigned a blueprint destination
      and a tier (invariant, policy, presentation).
- [ ] List of business policies that are hard-coded today, with how an app
      would set each.
- [ ] Owner review of the policy list before phase 7.

### 3. Mechanical moves inside core — first pass done

- Create the blueprint folders in `packages/core/src`.
- Move files that are already cleanly one layer. No logic changes.
- Add the boundary check to CI in report-only mode, then enforce it folder by
  folder as each becomes clean.
- Move `scripts/ci` checks to `tools/`.

Done on `restructure` on 2026-11-22 (steps 0a, 0b, 0c, 1, 2 and 3 of the
restructure map, section 7). Every commit is a `git mv` plus import-path
changes; no logic, exported name or module-level state changed.

Safety net:

- `bun run api:check` compares the names exported by `@conduit/core` with
  `scripts/ci/api_snapshot/core_root.txt` (1,919 names: 1,092 values, 798
  types, 29 both). The file is byte-identical before and after the moves.
  `core_entry_points.txt` records the other subpaths of the package `exports`
  map. `bun run api:update` rewrites both.
- `bun run boundaries:check` reports imports that break the blueprint's
  layering and direct I/O in `protocol/`. It is report-only except for
  `protocol`, which is enforced (`--enforce protocol`).
- 60 deep import lines in tests now go through the barrel and 11 were split;
  10 keep deep paths (namespace imports and names the barrel does not export).

Moved to their destination (94 files, about 25,600 lines):

| Destination     | Files | Lines | Contents                                                                                             |
| --------------- | ----- | ----- | ---------------------------------------------------------------------------------------------------- |
| `protocol/`     | 26    | 5,466 | kernel 6, checkout 5, catalog 3, messaging 3, shipping 3, identity 2, orders 2, network 1, pricing 1 |
| `engine/`       | 26    | 5,941 | account 7, runtime 5, wallet 5, messaging 3, ports 2, merchant 2, shop 2                             |
| `platform-web/` | 24    | 9,945 | signers 12, relay 5, storage-dexie 3, rates 2, media 1, storage 1                                    |
| `wallets/`      | 4     | 2,144 | nwc 3, webln 1                                                                                       |
| `react/`        | 14    | 2,134 | `ConduitSessionContext` and 13 hooks                                                                 |

Parked in `packages/core/src/legacy/` (67 files, 63,890 lines): everything
else from the old flat `protocol/` folder, including its barrel
(`legacy/index.ts`). These are the files that need splitting, plus the files
that are pure by body but import one of them. `legacy/` empties as phase 4
splits them. `protocol/` now holds only pure modules.

Each `protocol/<module>/` has an `index.ts` (`export *`), and core code outside
`protocol/` imports a module through it. The two barrels (`src/index.ts`,
`legacy/index.ts`) keep file-level paths so the exported name list does not
widen.

Boundary check after this pass (violations, of which type-only):

| Rule                                                  | Count | Type-only |
| ----------------------------------------------------- | ----- | --------- |
| `protocol/` imports outside `protocol/`               | 7     | 7         |
| `protocol/` direct I/O                                | 1     | 1         |
| `engine/` imports outside `protocol/`                 | 67    | 17        |
| `engine/shop` and `engine/merchant` import each other | 0     | 0         |
| `platform-web/` imports above `engine/ports`          | 31    | 3         |
| `wallets/` imports above `engine/ports`               | 8     | 3         |
| `react/` imports below `sdk/`                         | 33    | 7         |

`protocol` has no runtime violation. Its seven type-only imports reach record
types in `db/`, `schemas/`, `types/` and three `legacy/` files. The record
type move (map step 5, below) removed the ones that pointed at `db/`.

Deferred, with reasons:

- **`verify-worker.ts`** stays in `legacy/` beside `verified-public-event.ts`,
  which builds the Worker URL relative to its own file. Both move when that
  file is split (map step 4d). Done in phase 4.
- **Four files the map lists as pure are not**: `account-network-evidence.ts`,
  `account-network-routing-policy.ts`, `network-preference-delivery.ts` and
  `product-deletion.ts` import `isVerifiedNostrEvent` from
  `verified-public-event.ts` (a Worker pool and a `window` read) at runtime,
  directly or through each other. They wait in `legacy/` for step 4d. The
  provably pure set is 26 files, not 30. Moved in phase 4.
- **Index-only entry outside `protocol/`.** For `engine/messaging`,
  `engine/runtime`, `engine/wallet` and `platform-web/signers` an index would
  close a runtime import cycle through a file that is still tangled with
  `legacy/`, and the cycle check allows none. The other folders could take
  one, but they hold module-level state, so a change in evaluation order is
  not a mechanical change. Revisit as each folder becomes clean.
- **Root and area files not in the flat `protocol/` folder that need
  splitting** (`config.ts`, `app-links.ts`, `checkout-intent.ts`,
  `db/index.ts`, `schemas/index.ts`, `pricing/rates.ts`, `AuthContext.tsx`,
  four hooks, `wallet-migration.ts`) stay where they are.
- **Files leaving core** (`bug-report.ts`, `build-info.ts`,
  `wallet-provider-label.ts`) and `mock-invoice.ts` (to `testing/`) are later
  steps.
- **Characterisation tests for the money paths** (map step 0d) were deferred
  in this pass and written in the next one; see below.
- **`scripts/ci` to `tools/`** is not done.
- Seven lint findings that already existed in five core files (core has no
  lint script) carry `eslint-disable-next-line` comments so the pre-commit hook
  accepts the moved files. They need real fixes; one of them
  (`preserve-caught-error`) changes behaviour slightly.

Package `exports`: new patterns `./engine/*`, `./platform-web/*`, `./react/*`
and `./legacy/*`; `./protocol/*` now resolves under the pure folder; the
local-key subpath is blocked at its new location. Aliases remain for one
release for the old subpaths of every file moved out of `hooks/`, `context/`,
`wallets/` and `pricing/`, and for the four `./protocol/<name>` subpaths that
apps and tests imported. Deep imports in apps, `ui`, tests and scripts that
pointed at a moved file already use the new path.

#### Characterisation tests (map step 0d) — done

Written on `restructure` on 2026-11-22. 256 tests in eight files named
`*.characterization.test.ts`; the suite is 494 tests. They pin what the code
does today, including behaviour that looks wrong, so that a later split that
changes an outcome fails a test. No production code changed. `tests/README.md`
has the table of files.

What they cover:

| File                                                                     | Tests | Pins                                                                                                           |
| ------------------------------------------------------------------------ | ----- | -------------------------------------------------------------------------------------------------------------- |
| `packages/core/tests/order-lifecycle.characterization.test.ts`           | 72    | Buyer payment lifecycle: create, claim, mark paid, proof delivery, external proof, receipt, recovery, patching |
| `packages/core/tests/merchant-order-acceptance.characterization.test.ts` | 63    | Order acceptance, stock decrement, inventory publication and its recovery                                      |
| `packages/core/tests/order-messages.characterization.test.ts`            | 62    | Order message wire format, parsing, status derivation, conversation grouping                                   |
| `packages/core/tests/shipping-allocation.characterization.test.ts`       | 7     | `allocateShippingPolicySats`                                                                                   |
| `tests/order-payment-service.characterization.test.ts`                   | 11    | Market payment service: wallet success, failure, ambiguity, proof submission                                   |
| `tests/merchant-invoice.characterization.test.ts`                        | 21    | Merchant invoice creation, validation, delivery states                                                         |
| `tests/order-paid-derivation.characterization.test.ts`                   | 16    | Paid state as the buyer view and the merchant queue derive it                                                  |
| `tests/checkout-pricing.characterization.test.ts`                        | 4     | `buildCheckoutPricingIntent`, sats path                                                                        |

What they do not cover:

- The order message as the apps build it. The buyer order rumor is assembled
  inline in `apps/market/src/routes/checkout.tsx` and the merchant one in a
  private function of `merchant-order-publish.ts`; the tests rebuild both
  shapes instead of calling that code.
- The shipping-quote group form on the wire.
- Publishing: `publishBuyerOrderMessage`, `publishMerchantOrderMessage`, the
  paid-confirmation replay, NIP-17 wrapping and relay delivery.
- Zap receipt observation, payment with an updated address or a renewed
  invoice, `resendOrderProof`, `prepareMerchantInvoicePaymentAction`.
- Fiat conversion and the shipping-policy paths of
  `buildCheckoutPricingIntent`.
- Merchant payment automation, React and route code, behaviour across tabs.

The tests pin several behaviours that need an owner decision before the code
they sit in is split; they are listed in the hand-over report for this pass
and belong in "Open items" once triaged. The two most serious: a wallet
exception after the invoice is handed over is recorded as `failed`, so the
next attempt can pay a second invoice; and the known-deletion check in order
acceptance never fires for tombstones read from storage.

#### Record types to `protocol/` (map step 5) — first pass done

Done on `restructure` on 2026-11-22. Type-only; the emitted JavaScript of
every touched file is identical and the API snapshot is unchanged.

- 77 record types (763 lines) left `db/index.ts`, which went from 1,740 to
  1,081 lines. 9 plain types left `types/index.ts` and 3 read-evidence types
  left `legacy/account-network-evidence.ts`. The old files import and
  re-export them.
- They are in `model.ts` of the owning module: network 30, catalog 20, orders
  13, identity 8, checkout 8, shipping 5, kernel 3, messaging 1, cart 1
  (`protocol/cart` is new).
- Eight record types stay in `db/index.ts` because they reference types that
  are zod-inferred or live in `engine/` or `legacy/`: `StoredOrder`,
  `CachedProduct`, `AccountNetworkLocalState`, `StoredMerchantPendingInvoice`,
  `StoredWalletCredential`, `OrderPaymentTarget`, `OrderLifecycleItem`,
  `OrderLifecycle`. `Product`, `Order` and `OrderItem` stay in
  `types/index.ts` for the same reason. They move with the schema split in
  phase 4.

Boundary check after this pass (violations, of which type-only):

| Rule                                                  | Count | Type-only |
| ----------------------------------------------------- | ----- | --------- |
| `protocol/` imports outside `protocol/`               | 6     | 6         |
| `protocol/` direct I/O                                | 0     | 0         |
| `engine/` imports outside `protocol/`                 | 64    | 14        |
| `engine/shop` and `engine/merchant` import each other | 0     | 0         |
| `platform-web/` imports above `engine/ports`          | 31    | 3         |
| `wallets/` imports above `engine/ports`               | 8     | 3         |
| `react/` imports below `sdk/`                         | 29    | 3         |

Total 138, down from 147. `--enforce-types` is not on for `protocol`: six
type-only imports remain. Three reach `Product` and zod-inferred types in
`types/` and `schemas/`; three reach types declared in `legacy/` files
(`auth-session.ts`, `private-message-primitives.ts`, `orders.ts`). All six go
with the phase 4 splits of those files.

### 4. Split mixed files — done

- Files that mix pure rules with storage or relay calls are split: rules to
  `protocol/`, I/O to `platform-web/` or `engine/`.
- Largest first: `commerce.ts`, `relay-publish.ts`, `relay-reader.ts`,
  `schemas/index.ts`, `db/index.ts`.
- Reset the database schema to version 1 as part of the `db` split.

#### The five root splits (map step 4) — done

Done on `restructure` on 2026-11-22, one commit per file plus one for the
files they unblocked. Code was moved, not rewritten; where an entry point
needed configuration, a pure version that takes it as an argument went to
`protocol/` and a thin wrapper with the old signature stayed in `legacy/`.

| File                       | Now                                                                                                                                                                                                                                               | Left in place, and why                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config.ts`                | No environment or `window` read. `defineConduitConfig` (pure, validating) and `configure`. Registry types and the URL normaliser in `protocol/network/app-relay-registry.ts`. Each app has `src/env.ts`, the first import of `main.tsx`.          | The first-party relay set (`CANONICAL_*`), `conduitAppConfigInput` and the relay-map banner stay in `config.ts`: the relay policy check allows relay URLs in that file only. |
| `relay-settings.ts`        | `protocol/network`: `relay-url.ts`, `relay-list-codec.ts`, `relay-settings-model.ts`. `platform-web`: `storage/relay-settings-store.ts`, `relay/relay-info-scan.ts`, `signers/nip07-relay-preferences.ts`.                                        | 526 lines: the E2E-isolation normalisers, default settings, plan selectors and inbox candidates, all of which read `config` or stored settings.                              |
| `nip89.ts`                 | `protocol/kernel/nip89.ts`: every rule takes the app identity as an argument.                                                                                                                                                                     | The two first-party identities and the entry points that look one up by app id. Callers still pass an app id; a codec gets the identity argument when it is split.           |
| `verified-public-event.ts` | `protocol/kernel/verified-event-table.ts` (the one table, the synchronous check) and `verified-event.ts` (safe names). `platform-web/relay/public-event-verification.ts` (Worker pool, `admitPublicEvent`, `verifySignedEvents`) with the worker. | A re-export at the old path.                                                                                                                                                 |
| `lightning.ts`             | `protocol/checkout/lightning-invoice.ts` (network-dependent functions take the network as an argument). `wallets/lightning-address/lnurl.ts`. `normalizePubkey` to `protocol/kernel/pubkey.ts`.                                                   | `waitForZapReceipt` (reads relays) and eight wrappers that pass `config.lightningNetwork`.                                                                                   |

Configuration, as built:

- `defineConduitConfig({ network: { defaultRelay, ... }, ... })` returns the
  resolved `ConduitConfig`. `network.defaultRelay` is required; without it the
  call throws a message naming the setting and `VITE_DEFAULT_RELAY_URL`. With
  no `network.appRelays`, every relay role is the default relay, which is the
  template case.
- `configure(config)` puts it in force. The exported `config` object keeps its
  shape; before `configure` every property throws an error naming
  `configure()`, after it the object is plain data.
- The first-party apps pass today's relay set explicitly through
  `conduitAppConfigInput(env)`. `VITE_DEFAULT_RELAY_URL` overrides the default
  relay; unset, it is `wss://relay.conduit.market`. For these apps it keeps
  its old effect (an extra public read relay) and does not change the relay
  registry.
- No module of core or `ui` reads `config` while it is being imported. A
  production bundle evaluates shared chunks before the entry module, so
  "import the env module first" is not enough on its own; the two module-scope
  reads were made lazy, and `tests/core-import-before-configure.test.ts` keeps
  it that way.
- `bun test` preloads `scripts/support/configure_core.ts` (first-party
  settings, `VITE_*` overrides from the process environment). Scripts that
  import core import it first.

Verification admission: the table can record an event as verified without
checking it, and the Worker pool now reaches it from another module. Only
`verified-event.ts` and `public-event-verification.ts` may import the table
file; a test enforces that, the kernel index does not export it, and the
package blocks it as a subpath.

Then moved to `protocol/`, pure now that they import no mixed module:
`account-network-evidence`, `account-network-routing-policy`,
`network-preference-delivery`, `relay-authority` (network), `product-deletion`,
`product-schema` (catalog), `shipping-policy-model` (shipping).

Public names added: `defineConduitConfig`, `configure`, `isConduitConfigured`,
`ConduitConfigInput`, `ConduitNetworkConfigInput` (root and `./config`);
`conduitAppConfigInput`, `configureConduitApp`, `ConduitAppEnv` (`./config`
only). None removed. `./protocol/kernel/verified-event-table` is a blocked
subpath.

Boundary check after this pass (violations, of which type-only):

| Rule                                                  | Before | After | Type-only after |
| ----------------------------------------------------- | ------ | ----- | --------------- |
| `protocol/` imports outside `protocol/`               | 6      | 9     | 9               |
| `protocol/` direct I/O                                | 0      | 0     | 0               |
| `engine/` imports outside `protocol/`                 | 68     | 57    | 11              |
| `engine/shop` and `engine/merchant` import each other | 0      | 0     | 0               |
| `platform-web/` imports above `engine/ports`          | 31     | 26    | 2               |
| `wallets/` imports above `engine/ports`               | 8      | 4     | 1               |
| `react/` imports below `sdk/`                         | 30     | 27    | 1               |

Total 123, down from 143. `protocol/` is 61 files and about 11,500 lines;
`legacy/` is 60 files and about 58,600 lines.

Deferred, with reasons:

- **`--enforce-types` is still off for `protocol`.** Nine type-only imports
  remain. Five are the old ones that need `schemas/index.ts`, `types/index.ts`,
  `orders.ts` and `private-message-primitives.ts` split (zod-inferred
  `Product` and `ProductSchema`, `ParsedOrderMessage`, `ParsedDirectMessage`).
  Four are new: `account-network-evidence` and
  `account-network-routing-policy` describe read results whose types are
  declared in `engine/runtime`, `platform-web/relay` and `legacy/`. One old
  one (`AuthSessionMetadata`) was removed.
- **Core still reads the environment in three other files**:
  `build-info.ts`, `pricing/rates.ts` and `context/AuthContext.tsx`. They were
  never part of `config.ts`; they become config fields in phase 8 (or leave
  core, for `build-info.ts`).
- **The first-party relay preset is still inside core** (`config.ts`), and
  `order-relay-delivery.ts`, `AuthContext.tsx` and `ui`'s
  `RelaySettingsPanel.tsx` still import `CANONICAL_*` constants directly.
  Phase 8.
- **Files still held in `legacy/` by one import each**: `product-reference.ts`
  (an E2E-isolation normaliser that reads `config`), `order-status.ts`,
  `order-summary.ts`, `commerce-message-codec.ts` and
  `commerce-conversation-projections.ts` (`schemas/index.ts` and `orders.ts`),
  `product-family.ts` and `commerce-product-selection.ts` (`products.ts`),
  `anon-zap-checkout.ts` (`products.ts`, `shipping.ts`), `mock-invoice.ts`
  (`config`). `merchant-inventory.ts` has no runtime import outside
  `protocol/` but does its work through a database handle passed in; the map
  has it as a split, not a move.
- **Module-level caches in `protocol/`** besides the verified-event table: a
  memo of relay URL normalisation (`relay-url.ts`, moved with the code), a
  memo of verified BOLT11 signatures (`lightning-invoice.ts`, moved with the
  code), and two that were already there (`signed-event.ts`,
  `relay-read-provenance.ts`). None changes an answer, but the blueprint
  allows one table; either the rule or the caches need an owner decision.
- **Test fixture harnesses** under `apps/*/src/test-fixtures` are not loaded
  by anything in the repo. If one is used as a page entry it must import the
  app's `env` module first.

#### Storage behind repositories (map step 6) — done

Done on `restructure` on 2026-11-23, in ten commits (`9028e647` to
`6dc2acba`). Code was moved, not rewritten.

What it is now:

- No file in core outside `platform-web/storage-dexie/` holds the Dexie
  database, one of its tables, or opens a Dexie transaction. A type-based
  audit over the whole package confirms it. `storage-dexie` is 33 files and
  about 8,350 lines.
- `database.ts` holds the schema, the `db` handle and the three live-query
  subscriptions; `cache-maintenance.ts` holds cache scope and pruning.
  `db/index.ts` keeps the record types that still wait for the schema split,
  and re-exports `db` for the apps.
- Twelve repository interfaces that the code already declared are ports in
  `engine/ports/` (account-network state, relay-list and inbox evidence,
  account-network mutation, the three product outboxes, order relay delivery,
  and two small caches).
- The schema restarted at version 1: one declaration with the same 36 tables,
  primary keys and indexes as before. The default database name changed from
  `conduit` to `conduit-commerce`. Data in the old database is not migrated,
  and nothing deletes the old database.

How each file was moved:

| How                                                                                                   | Files                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Whole file, import paths only                                                                         | `commerce-inbox-store`, `merchant-inventory`, `local-product-write`, `local-product-stock`, `order-lifecycle`                                                                                                                                                                                                   |
| Repository object or factory moved whole; helpers that read config or verify events passed in by name | the four account-network files, the three product outboxes, `order-relay-delivery`                                                                                                                                                                                                                              |
| Each transaction and each single read extracted as a function; the workflow around it left in place   | `nip05`, `shopper-trust`, `social-hydrator`, `profile-search`, `relay-list`, `profile-cache`, `follows`, `shipping`, `merchant-shipping-settings`, `commerce-product-cache`, `private-message-delivery`, `merchant-order-publish`, `commerce-inbox`, `merchant-order-acceptance`, `merchant-inventory-recovery` |

Transactions. The code base has 95 calls of a `transaction` method. 71 of
them were Dexie transactions outside `storage-dexie` and moved there: 70
with identical text, and one (`storeCachedProducts`) changed in two lines,
because it assigned a variable of the calling function from inside the
transaction; it now writes it through a holder object. No transaction was
split, merged, or had its mode or table list changed, and no statement moved
into or out of one. The other 24 were not touched: 6 already in
`storage-dexie`, 9 on the signers' own IndexedDB vaults, 4 calls of the
wallet store's own `transaction` method from wallet code (they move with the
wallet and sign-in work), and 5 in the apps.

Evidence, besides the existing checks: every moved transaction was compared
by text before and after; six sub-tasks ran the same sequence of calls on an
in-memory IndexedDB against the code before and after and got identical
transcripts (about 8,500 lines in total, with every transaction's mode,
tables and outcome logged, including failing writes); the four whole-file
moves are byte-identical below their import blocks.

Left for later:

- **The apps still use `db` directly** in nine files (cart, payment attempts,
  the two orders screens, merchant invoice, acceptance publication, listing
  delivery, staged repair, the merchant dashboard). They move with the app
  steps. Until then the package root keeps exporting `db`.
- **Ports are written only where an interface already existed.** The other
  storage functions are plain exported functions; a workflow gets its port
  when it moves into `engine/`.
- **Five files moved into `storage-dexie` whole, rules included.** Their
  pure rules and the reconciliation workflow in `order-lifecycle` are split
  out in the next step.
- **Three old tables** (`orders`, `messages`, `orderMessages`) and their
  reader (`migrateLegacy`) are still there, as is the old-format half of
  `wallet-migration.ts`.
- **Core grew by about 1,000 lines** in this step (function signatures,
  parameter types of passed-in helpers, port files), after the schema
  collapse took out about 185.

Boundary check after this pass (violations, of which type-only):

| Rule                                                  | Before | After | Type-only after |
| ----------------------------------------------------- | ------ | ----- | --------------- |
| `protocol/` imports outside `protocol/`               | 9      | 9     | 9               |
| `protocol/` direct I/O                                | 0      | 0     | 0               |
| `engine/` imports outside `protocol/`                 | 57     | 60    | 13              |
| `engine/shop` and `engine/merchant` import each other | 0      | 0     | 0               |
| `platform-web/` imports above `engine/ports`          | 26     | 37    | 6               |
| `wallets/` imports above `engine/ports`               | 4      | 4     | 1               |
| `react/` imports below `sdk/`                         | 27     | 27    | 1               |

Total 137, up from 123. The rise is not new coupling: files that left the
unchecked `legacy/` folder brought their existing imports of other legacy
files into a checked folder. `protocol/` is 74 files and about 12,300 lines;
`legacy/` is 55 files and about 51,300 lines.

#### The rest of core split (map step 7) — done

Done on `restructure` on 2026-11-23, in 23 commits (`44f56959` to
`477f0c9e`). `packages/core/src/legacy/` no longer exists. Code was moved,
not rewritten.

What it is now:

| Folder          | Files | Lines  | Was (after the root splits) |
| --------------- | ----- | ------ | --------------------------- |
| `protocol/`     | 126   | 26,050 | 61 files, 11,500 lines      |
| `engine/`       | 80    | 45,370 | 27 files, 6,000 lines       |
| `platform-web/` | 62    | 19,270 | 29 files, 10,500 lines      |
| `wallets/`      | 6     | 2,530  |                             |
| `react/`        | 16    | 2,270  |                             |
| `legacy/`       | 0     | 0      | 60 files, 58,600 lines      |

Core is about 104,000 lines. Still outside the layered folders: `config.ts`,
`bug-report.ts`, `build-info.ts`, `context/AuthContext.tsx`, four hooks in
`hooks/`, and the re-export-only entries `db/`, `schemas/`, `types/`,
`utils/`, `exports.ts` and `index.ts`.

How each file was split:

- Every declaration that is pure went to `protocol/<module>/`; the rest of
  the file went, as it was, to `engine/<area>/` (or `platform-web/` for
  browser storage and image handling). A tool classified each declaration by
  following what it uses, across files, down to I/O globals, I/O packages,
  `config` and module-level state; each move was then read.
- Thirteen files were entirely pure and moved whole into `protocol/`: the
  order message codec, order status, order summary, the conversation
  projections, the commerce message codec, product family, shipping
  allocation, the anonymous-zap checkout rules, and others.
- The zod schemas, the plain types and the stored record types that were
  still in `schemas/`, `types/` and `db/` are in the owning module's files;
  those three folders are re-export-only entries.
- The pure rules inside the five storage files that had moved whole
  (`order-lifecycle` and others) are in `protocol/`; the storage files keep
  only database code.
- `engine/catalog/` is a new shared area for workflows that both the buyer
  and the merchant side use (shipping option reads, the product cache and
  reads, `commerce.ts`, product references, app links).
- The flat barrel is `packages/core/src/exports.ts`.

Checks on every commit: all existing checks; the root package exports the
same 1,932 names throughout; and a comparison of every top-level declaration
in core before and after. Across the whole step no declaration changed text,
apart from four whose inline `import("...")` paths follow a moved file. No
transaction changed. The sign-in session file and four storage sub-tasks
also ran before-and-after transcripts.

Left for later:

- **`engine/` still imports relay, storage and config code directly.** The
  workflows moved as they were. Wiring them through ports is a separate pass,
  best done when the public entry (`sdk/`) is built. This is most of the 182
  layering violations.
- **Rules that reach `config` stayed in `engine/`.** The largest group is the
  account-network and relay-planning reducers, which are pure by body but
  call the relay URL normalisers that read the E2E isolation setting. They
  become `protocol/` code once that setting is passed as an argument.
- **`engine/catalog/commerce.ts` is still one 4,200-line file.** By topic,
  roughly: the shared product fetch pipeline (900 lines), product detail and
  by-id reads (1,550), relay fan-out wrappers (200), buyer and merchant
  conversations (200), the inbox refresh (180), direct-message threads
  (165), profile and follow-list reads (90), marketplace and storefront
  wrappers (75), the order-message cache (70) and test hooks (115). Its only
  mutable module state is the test-override object, which seven of those
  topics read; `createMeta`, `now` and the fan-out wrappers are shared by
  all the reads, and the inbox refresh by the order cache and both
  conversation kinds.
- **Private pure helpers stayed with their workflow** when only that
  workflow uses them (about 600 lines in `shopper-trust`, smaller clusters
  elsewhere).
- **Three files are due to leave core**, not to be split: `bug-report.ts`,
  `build-info.ts` and `wallets/wallet-provider-label.ts`.

Boundary check after this pass (violations, of which type-only):

| Rule                                                  | Before | After | Type-only after |
| ----------------------------------------------------- | ------ | ----- | --------------- |
| `protocol/` imports outside `protocol/`               | 9      | 1     | 1               |
| `protocol/` direct I/O                                | 0      | 0     | 0               |
| `engine/` imports outside `protocol/`                 | 60     | 139   | 24              |
| `engine/shop` and `engine/merchant` import each other | 0      | 0     | 0               |
| `platform-web/` imports above `engine/ports`          | 37     | 27    | 2               |
| `wallets/` imports above `engine/ports`               | 4      | 1     | 1               |
| `react/` imports below `sdk/`                         | 27     | 14    | 0               |

Total 182, up from 137. The rise is the workflows leaving the unchecked
`legacy/` folder: their existing imports are now counted. `protocol/` has one
type-only import left to remove (a relay-reader type named by the
account-network evidence model), after which `--enforce-types` can be turned
on for it.

#### Sign-in and the large hooks (map step 8) — moved, not restructured

Done on `restructure` on 2026-11-23 (`e34bf4bc`, `4bf005ba`). The sign-in
provider and the four large hooks are in `react/`; their exported rules and
plain types are in `protocol/identity/auth-connection.ts` and beside the
subjects they describe; the browser-extension connect and failed-attempt
resolution are in `platform-web/signers/auth-connect.ts`. `AuthProvider` and
every hook body are byte-identical, and both apps sign in and load every
route in a browser afterwards. The `context/` and `hooks/` folders are gone.

Not done, and why:

- **The provider was not broken into a sign-in workflow and a thin React
  wrapper.** It is one 1,476-line component. Its restore, multi-tab and
  remote-signer recovery behaviour depends on the order of five effects and
  on four separate "is this attempt still current" fences (the in-memory
  epoch, the stored revision, the restore-attempt counter and the pairing
  abort signal). Nothing tests that order; only one browser test mounts the
  provider at all. Splitting it is a rewrite, and it needs sign-in tests
  first.
- **The mkstack-style API was not built** (a list of logins, one hook with a
  method per sign-in type, an account switcher). Today there is exactly one
  stored session, guarded by revision and revocation records; a real list
  of logins changes what is stored for sign-in. That is a design decision
  for the owner, with the open question of whether to keep the existing
  signers or adopt `@nostrify/react`. A thin facade with mkstack's hook
  names over the single session is cheap and can be added when the template
  is written.

What someone splitting the provider later needs to know:

- It holds 14 reactive values, 3 created-once holders and 15 refs. Four
  ref and state pairs must move together (epoch and generation, recovery
  state, restore-pending, account identity); `disconnect` breaks the first
  pair on purpose so that a render during clean-up cannot capture a fresh
  generation.
- Restore starts, in the second effect, before the visibility, focus,
  online and storage listeners attach in the fourth and fifth. Under React
  strict mode the third effect's clean-up is what invalidates the first
  restore attempt.
- The restore effect is keyed on the identity of `connect`, which depends
  on the `signerClientIcon` prop; a changing prop would re-run restore.
- `connect` checks and writes state outside the cross-tab lock, and
  `connectWithoutLock` repeats the checks inside it, deliberately.
- It reads the environment on every render (`VITE_ENABLE_LOCAL_KEY_SIGNER`),
  re-reads the stored session on every render (the argument of a `useRef`),
  and reads `document.visibilityState` and `navigator.onLine` in four
  places with the same expression.

#### Checkpoint: order run on a local relay — passed

Run on 2026-11-23 after the core split, in mock mode with throwaway keys
against the local relay only. Publish shipping rates and a product, order
two, accept (stock 5 to 3), mock invoice, payment confirmed by hand, ship
with tracking, deliver, one message each way. Both apps showed the order
complete and no page raised an error. The automatic private inbox
declaration was published for the merchant (at first product publish) and
for the buyer (at checkout). Not covered: a real Lightning payment, and so
proof verification.

#### Logic out of `ui` and the apps (map steps 9 to 11) — moved, not merged

Done on `restructure` on 2026-11-23, in eleven commits from `63bd962c` to
`f4b55e84`. Every declaration that could move without changing its text is
now in core, in the folder its kind calls for: pure rules and plain types in
`protocol/`, workflows in `engine/shop` (buyer) and `engine/merchant`
(seller), browser storage in `platform-web/storage`, database code in
`platform-web/storage-dexie`, hooks in `react/`.

About 1,200 declarations moved. Two changed text, both on the seller's
stock path and only where a database call became a call to a repository
function; about 45 gained `export` so that the other half of a split file
could import them. Five
database transactions moved, all intact. Storage keys are unchanged.

|                                     | Before                 | After                 |
| ----------------------------------- | ---------------------- | --------------------- |
| `apps/market/src/lib` and `hooks`   | 81 files, 19,560 lines | 30 files, 4,250 lines |
| `apps/merchant/src/lib` and `hooks` | 43 files, 13,450 lines | 18 files, 1,500 lines |
| `packages/ui/src`, logic files      | 7 files, 680 lines     | none                  |
| Core                                | about 104,000 lines    | about 133,000 lines   |
| Core root names                     | 1,932                  | 2,436                 |

How each batch was checked: a per-declaration comparison with the previous
commit; a check through the type checker that every identifier in every
moved declaration still refers to the same declaration; the transaction
fingerprint; all the gate checks; and for the two extractions on the stock
path, a before-and-after transcript on a test database. Both apps then
loaded every route, and the order run below passed.

What stayed in the apps, and what it would take to move it:

- **Screen text.** Labels, copy, option tables, DOM ids, route paths and
  display ordering. This is where it belongs.
- **Rules tangled with screen text.** A function that derives a state and
  builds its label in the same body cannot move without being split, which
  is a rewrite: the seller's dashboard charts (the whole file), the buyer's
  timeline steps (typed with the `ui` package's stepper types), the pending
  merchant name, the product delivery notices, the seller's conversation
  status. Three buyer hooks stay because they call such functions.
- **Hooks that read app data or the router.** The four buyer browse hooks
  read the app's curated merchant list, which becomes a setting in phase 8;
  one hook uses the router.
- **Name clashes.** The buyer app's `pricing.ts` wraps core pricing
  functions under the same names. The seller app's
  `merchant-order-acceptance-publication.ts` wraps a core function under the
  same name and still makes six database reads from the app.
- **Logic written inline in `ui` components.** The relay settings review
  hook builds its messages inline; the wallet, invoice, tip, attachment,
  image upload and inbox recovery components hold their logic in the
  component body. Taking these apart is the screen work of phase 7.
- **Two routes read the database directly** (`apps/market/src/routes/orders.tsx`).

What this step did not do:

- **Nothing was merged.** Logic that exists in both apps now sits side by
  side in core under different names. The clearest case was `ShippingConfig`:
  core had two, and the seller's also carried a ships-from location. (Merged
  later the same day; see "Merging the duplicated logic" below.)
- **The engine still reaches storage and wallets directly.** The layering
  count rose from 197 to 261 as app workflows entered the checked folders.
  `protocol/` still has no runtime violation.
- **The root export list was not curated.** Every moved name an app uses is
  on the root, so each app's bundle can reach the other's workflows. They do
  nothing at load. Phase 9 sorts this out.
- **Code got moved, not smaller.** The apps lost about 27,000 lines and core
  gained about 29,000; the difference is import and export lists.

The guest contact ruling was applied as its own change (`2ab4a364`): a guest
must give an email and may give a phone.

#### Checkpoint: second order run on a local relay — passed

Run on 2026-11-23 after the app logic moved, the same way as the first: mock
mode, throwaway keys, a fresh local relay, nothing left the machine. Shipping
rates and a product with 5 in stock were published; the buyer ordered 2
(4,300 sats) giving no phone number; the seller accepted (stock republished
as 3), sent the mock invoice, confirmed payment by hand, sent tracking and
marked delivery; both apps show the order complete; a message went each way.
The relay ended with the same event counts as the first run. No page errors.
Nothing new looked wrong; the mock-mode oddities already listed in
`known-issues.md` are unchanged.

#### Checkout and orders screens (map steps 13 and 14) — done, real-payment run pending

Done on `restructure` on 2026-11-24 (`12e3ab5a` to `f743f166`). The three big
screens are display code over core hooks: they keep their text, markup and
open/closed interface state, and their logic moved into core with the same
statements.

| Screen               | Lines before | Lines after | Workflow                       | Hooks in `react/`                                                                           |
| -------------------- | ------------ | ----------- | ------------------------------ | ------------------------------------------------------------------------------------------- |
| Buyer `orders.tsx`   | 3,093        | 1,860       | `engine/shop/order-tracking`   | `useBuyerOrders`, `useSelectedBuyerOrder`, `useBuyerOrderDetail`                            |
| Seller `orders.tsx`  | 4,190        | 2,017       | `engine/merchant/fulfilment`   | `useMerchantOrders`, `useMerchantOrder`, `useMerchantOrderStock`, `useMerchantOrderActions` |
| Buyer `checkout.tsx` | 4,361        | 1,972       | `engine/shop/checkout-session` | `useCheckoutSession`, `useCheckoutOffer`, `useCheckoutActions`, `useCheckoutIntentImport`   |

Each screen took the same steps: the pure rules into `protocol/`; the send,
pay and order action bodies copied into the workflow folder as plain
functions over a scope the screen builds on every render; a scenario test
file pinning those copies before the screen switched to them
(`tests/buyer-order-tracking.scenario.test.ts`,
`tests/merchant-order-fulfilment.scenario.test.ts`,
`tests/checkout-session.scenario.test.ts`); then the remaining state, refs,
effects and queries into the hooks, called in an order that keeps every
effect where it was. A script compared each moved body and hook block with
its old text. The workflows are not the `machine.ts` and `effects.ts` of
phase 7; that would have redesigned the money path. The real-payment run
on a controlled relay is still to do. What the moves found is in
`known-issues.md`.

Done before (`31a9cfd8`): the twelve places where a screen or an app file
still read the database directly now call named read functions in
`platform-web/storage-dexie`. No app file imports the database handle.

#### Settings, curated exports, built core (map step 15, trimmed) — done

Done on `restructure` on 2026-11-23.

**Settings** (`8e44ab75`). An app passes a settings object beside its
environment; every key defaults to what the code did before.

| Setting                          | Default                              | Effect when changed                                                                                                                                                                                                                                       |
| -------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.name`                       | "Conduit"                            | The product name in interface text of both apps and the component kit. Legal pages, the About page and the tip recipient keep the Conduit name; so do about 40 messages inside core.                                                                      |
| `catalog.defaultSource`          | "combined"                           | Which products a shopper sees first.                                                                                                                                                                                                                      |
| `catalog.curatedMerchantPubkeys` | none (the buyer app passes its list) | The sellers of the curated source.                                                                                                                                                                                                                        |
| `checkout.flows`                 | pay now and order first              | A flow left out is not offered and cannot be chosen. With only pay now, an order that cannot be paid at checkout is blocked with the reason. With only order first, a guest cannot check out (a guest may only pay now) and is asked to connect a signer. |
| `checkout.guest.enabled`         | on                                   | When off, a signed-out visitor at checkout is asked to sign in; no guest identity is created.                                                                                                                                                             |
| `checkout.guest.requirePhone`    | off                                  | When on, the guest validators require a phone and the field is marked. The order schema never requires one.                                                                                                                                               |
| `tips.enabled`                   | on                                   | When off, no tip entry is rendered and preparing a tip is refused.                                                                                                                                                                                        |

The default paths were checked by the full order run. The non-default
checkout paths were checked by reading and by unit tests of the pure rules,
not in a browser.

**Curated exports** (`7b441719`). The package root exported 2,448 names; the
apps and the component kit use 763. The root now lists exactly those, each
from the file that declares it. `src/internal.ts` keeps the full list for
tests and is not a package entry. `package.json` maps the nine subpaths that
something imports; the folder patterns are gone, so an unlisted file cannot
be imported from outside the package. The API snapshot records the 763 names
and fails on any change.

**Built core** (`fc79b0d6`). Each entry in core's exports map has a built
variant (`dist`) under the condition `conduit-built`; both apps add that
condition for a build, so every built app consumes core as a built package.
The dev server, tests and CI scripts read source. The order run passes
against both apps built this way. If `dist` is missing the bundler falls
back to source without an error; the root build script builds core first.

Not done from the original phase 9: `createConduitClient`, removing
module-level singletons, the `testing/` fakes, and publishing.

#### Merging the duplicated logic — done 2026-11-23

The owner ruled that logic both apps brought into core is merged now. A
script listed every top-level name declared more than once across core, `ui`
and the apps, and split the groups into identical text and differing text.

- **Identical copies** (`f485041c`): 34 copies of 22 helpers deleted; the
  copy kept is in the lowest layer its users may import.
- **Copies an owner ruling settles** (`189ffe0b`, `9825d471`): fallback
  currency USD, product titles up to 200 characters, profile field lengths
  from core, one `ShippingConfig` with an optional ships-from location,
  invoiced and refund-requested orders "in progress" for the buyer, the
  checkout's profile rule for the seller's payment setup notice, a validated
  Lightning address in the wallet check, strict zap relay URLs, and
  normalised relay lists for listing and deletion publishes. Each change has
  a test that names what the losing copy did
  (`packages/core/tests/owner-policy-rulings.test.ts` and
  `tests/order-paid-derivation.characterization.test.ts`).
- **Copies that differ only in detail** (`20501883`): wording, spelling or a
  guard; 169 lines removed.

Most of the 143 differing groups were not duplicates at all: route and page
components, module-private constants, and engine functions that wrap a pure
one to bind config. Copies whose difference reaches payment, publishing or
storage were left apart and are listed in `known-issues.md`.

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

## Policy decisions from the owner (2026-11-22)

- Every headline item in section 5.1 of the map becomes a setting, with
  today's value as the default.
- Guest contact: email is always required. Phone is an optional extra that an
  app may turn on. (Today core accepts either and the buyer app demands both.)
- Other values that disagree between layers: whose products show first is
  "combined"; fallback currency is USD; an invoiced order counts as "in
  progress" in both apps; title length is 200; profile field lengths come from
  core.
- Section 5.2: the suggested positions stand, with these rulings:
  - Manual "confirm payment" stays.
  - The order of steps (accept, invoice, confirm payment, stock) is a merchant
    setting, offered as named workflow variants, not as separate switches.
  - Private inbox: the app sets up a NIP-17 inbox (kind 10050) on the default
    relay for any buyer or merchant who has none, so both sides always have a
    common place to exchange messages. It is only done when the lookup proves
    there is no existing declaration, never when the lookup was incomplete.
    Built on 2026-11-22 (`ensurePrivateInbox` in `engine/account`): runs when
    a signed-in buyer places an order and when a merchant first publishes a
    product; costs one extra signature; lists the app relays flagged for
    private inbox. Tested at unit level only; not yet exercised in a browser.
  - Because of that, the default relay is a required environment setting for
    template builds, and the template's `AGENTS.md` says so (see the
    blueprint).
  - Email delivery of orders to merchants is on hold until the other items
    are finished.
  - The removed-countries list is locked: an app may add to it, not remove.
  - Tips to the Conduit project are off by default in templates.
- Overselling is the merchant's choice (see open items).

## Open items

- Decided 2026-11-22: step 4 of the map (the five root splits) is approved.
- Decided 2026-11-22: keep the two app relays and the public zap-receipt
  relays. The Clave signer relay is still to be decided.
- Decided 2026-11-22: the core package keeps the name `@conduit/core` if the
  owner holds that npm scope (not yet checked; otherwise a scope they do
  hold). It is published privately first (GitHub Packages) while the exported
  surface is still changing, and goes public at 1.0 when templates ship.
  `ui` stays private. A licence must be chosen before going public.
- Decided 2026-11-22: an order counts as paid in two ways only, a payment
  secret that matches the invoice or the merchant's confirmation, and the
  order records which. To be built, with tests first.
- Decided 2026-11-22: mock mode gets a working buyer payment path, so a full
  purchase can be tried without real money.
- Decided 2026-11-22: the Clave signer relay stays.
- The web-of-trust feed will be an endpoint on the new Conduit relay, which is
  not built yet. Its contract waits until the settings work.

- Decided 2026-11-22: what happens when an order exceeds stock is the
  merchant's choice (stop the checkout, or allow backorders). Core keeps one
  stock implementation with that mode; the seller app's older clamp-to-zero
  path is removed. The choice has to be published with the listing so that any
  storefront honours it. Built in phase 8.

- Triage of [money-path findings](money-path-findings.md): two serious (a
  possible double payment; the deleted-product check at order acceptance never
  fires) and about thirty smaller ones, all inherited, none fixed yet.

- The NWC wallet for the real-payment test.
- Owner review of the policy list from the map.
- Whether to reduce the app relays to `relay.conduit.market` alone, and
  whether the public zap-receipt relays and the Clave signer relay stay.
- The REST contract for the web-of-trust feed: what the endpoint takes and
  returns, and who hosts it.
- npm scope and name for the published core.
