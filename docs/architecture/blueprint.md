# Core library blueprint

The target shape of the `core-commerce` repository. The
[plan](plan.md) describes how the existing code gets there.

First written 2026-11-12 against conduit-mono `main` at `6a67eb6e`. Revised
2026-11-22 for the `core-commerce` repository after Spark, event markets and
the Cloudflare Workers were removed. Figures about today's code are measured on
branch `delete-forward` at `7a00d988`.

## Why this exists

The company wants to change business rules and UI/UX without touching the
commerce core and without risk of breaking it. The model is MKStack: a base
that defines how things work, and a template that people (and coding
assistants) build their own apps on.

One difference from MKStack is deliberate. MKStack's logic lives in the
template's own source, so an assistant can edit any of it. Here the core is a
**published, versioned package that apps install**. An app cannot edit it by
accident, and it takes core changes by upgrading a version.

## Principles

1. **Three tiers, kept apart.** Every piece of logic is an invariant, a policy
   or presentation (see the next section). Most confusion in the old code came
   from mixing them.
2. **Dependencies point one way**, and a CI check enforces it.
3. **Invariants are pure.** Anything that decides "is this order paid?" or
   "is this event valid?" makes no network, storage or wallet calls, so it can
   be tested with plain inputs and outputs.
4. **The outside world sits behind interfaces** (storage, relays, signer,
   wallet, rates, media, clock), each with a real implementation and a fake
   for tests.
5. **Workflows are headless.** "Run a checkout" is an object with states and
   actions, not logic inside a screen.
6. **Buyer and merchant code never import each other.**
7. **Apps are thin:** screens, navigation, branding, one config file, and
   whatever policy functions they choose to supply.

## The three tiers

| Tier         | What it is                                                            | Examples                                                                                                                                                             | Where it lives                                                                    | Who changes it                 |
| ------------ | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------ |
| Invariant    | Must be identical in every app. Getting it wrong loses money or data. | Event and message formats; signature and admission checks; "paid" derived only from proof; stock accounting; encryption; which relays a read or write may touch      | Core, fixed                                                                       | Engineers, rarely, with review |
| Policy       | A business choice. Core supplies the mechanism and a default.         | Payment methods offered; guest checkout on or off; shipping rate rules; order limits; display currency; default relays and media servers; which sellers a feed shows | Mechanism in core; the choice in the app's config or a function the app passes in | The business owner, per app    |
| Presentation | What the user sees.                                                   | Screens, flow order, copy, layout, branding                                                                                                                          | App                                                                               | Anyone, freely                 |

Rules that follow from the table:

- An app never needs to edit core to make a policy or presentation change. If
  it does, core is missing an extension point, and that is a core bug.
- Core never contains a hard-coded business choice without a way to override
  it. The list of such choices in today's code is in the restructure map.
- A policy function supplied by an app can narrow or choose among what core
  allows. It cannot switch off an invariant. For example, an app may decide
  which payment methods to offer; it may not mark an order paid.

## Layers

```
apps (market, merchant, your app)     screens, routes, branding, config, policy
   |
   +--> ui                            component kit; no business logic
   |
   +--> core  (one package, layered by folder)
          react/          provider and hooks
            |
          sdk/            one client object: the public API
            |
          engine/   <---  platform-web/, wallets/
          (workflows       (implementations of the
           + ports)         engine's interfaces)
            |                   |
            +---> protocol/ <---+
                  (pure rules, no I/O)
```

Inside core, a folder may import only from folders below it in the diagram.
Apps and `ui` import only core's public entry points (`sdk`, `react`, and
exported types).

## Directory layout

```
core-commerce/
  packages/
    core/                  PUBLISHED. One package, layered by folder.
      src/
        protocol/          PURE. No I/O, no browser, no React.
          kernel/          events, signing and verification, kinds, money, ids,
                           errors
          catalog/         products, variations, stock rules
          cart/            cart lines, grouping, totals
          shipping/        policies, zones, quotes, allocation
          pricing/         currencies, conversion, rounding
          orders/          order lifecycle, order message formats
          checkout/        plans, payment targets, proofs
          messaging/       private message formats, conversation rules
          identity/        profiles, verification, trust
          network/         relay lists, routing policy, inbox declarations

        engine/            Workflows. Depends on protocol only.
          ports/           interfaces: Storage, RelayTransport, Signer,
                           WalletProvider, RateSource, MediaStore, Clock,
                           CatalogSource
          shop/            browse, cart, checkout-session, order-tracking,
                           messages
          merchant/        product-editor, publishing, inventory, order
                           acceptance, fulfilment, shipping-settings
          messaging/       inbox, conversations, delivery; shared by shop
                           and merchant
          account/         sign-in, profile, network-settings
          wallet/          connect, balance
          runtime/         outbox, retries, pruning, background jobs

        platform-web/      Browser implementations of the ports.
          storage-dexie/   schema, one repository per record type
          relay/           connection pool, health, read and publish
          signers/         browser extension, remote signer, local key
          rates/           rate provider clients
          media/           media server client

        wallets/           Wallet implementations.
          nwc/
          webln/
          lightning-address/

        sdk/               createConduitClient(config): wires the above
                           together. The only supported API.
        react/             ConduitProvider and hooks over the SDK.
        testing/           Fakes for every port, signed-event builders, an
                           in-memory relay, a buyer-plus-merchant scenario
                           harness.

    ui/                    Component kit for the first-party apps. Components
                           only: no business logic, no storage, no relays.

  apps/
    market/                routes/, screens/, branding/, config.ts
    merchant/              same shape
  templates/
    shop/                  starter on the published core only, with AGENTS.md
    sell/                  starter on the published core only, with AGENTS.md
    shared/                content every app needs but core should not own:
                           legal pages, About page, tip dialog
  tools/                   CI checks: boundaries, cycles, size ratchet, API
                           snapshot
  docs/                    architecture, decision records, recipes
```

Changes from the first version of this document:

- `protocol`, `engine`, `platform-web`, `wallets`, `sdk`, `react` and `testing`
  are folders in one package, not seven packages. The boundary check gives the
  same protection with one thing to version and publish.
- `protocol/event-markets`, `wallets/spark` and `services/` are gone with the
  features they held.
- `protocol/cart` and `protocol/messaging` are added; both exist as distinct
  areas in today's code.
- App names stay `market` and `merchant`.

## What an app can change

### Through configuration

One typed object passed to `createConduitClient`. Indicative contents; the
restructure map holds the full list drawn from today's hard-coded values.

| Area      | Settings                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| Identity  | App name, app id, branding, official hostnames                                                                |
| Network   | Default relays by role, media servers, search relay                                                           |
| Checkout  | Checkout modes offered, payment methods offered, guest checkout and its required contact fields, order limits |
| Pricing   | Display currencies, rate source, rounding                                                                     |
| Shipping  | Default policy templates, supported regions                                                                   |
| Catalog   | Default source (following, curated list, combined), page sizes, sort options                                  |
| Merchants | Listing constraints, required setup steps before publishing                                                   |
| Features  | Tips, public zap receipts, trust score display                                                                |

No environment variables are read below `apps/`. The app turns its own
environment into this object.

### Through functions the app supplies

Where a choice needs logic, core defines an interface and the app passes an
implementation. The first two are needed now.

- **`CatalogSource`** — which sellers or listings a feed should show. See the
  next section.
- **`ShippingRateRule`** — optional override for how a shipping quote is
  calculated from cart and destination. Core validates the result (non-negative,
  right currency, covers every line).

Further extension points are added only when a real policy needs one.

Not everything that looks like a setting is one. Parser bounds, identifier
formats, the countries removed from shipping, guest data lifetime and the age
limit on a rate used at checkout are compatibility or legal bounds; the
restructure map lists these separately for an owner decision before any is
made configurable.

### Custom feeds from an external service

A feed built from a web-of-trust score, served by a REST endpoint, is a policy:
it decides _whose_ products appear. It lives in the app, not in core.

How it fits:

1. Core defines the `CatalogSource` port: given the viewer's pubkey and a
   request for a page, return an ordered list of seller pubkeys (or listing
   addresses), optionally with a score per entry.
2. The app supplies an implementation that calls the REST endpoint. The
   endpoint URL and any key are app configuration.
3. Core fetches the listings from relays, verifies every event's signature,
   applies deletions and stock rules, and returns products to the UI in the
   order the source asked for.

The dividing line: **the service says who and in what order; core still
verifies what.** Product data returned by a REST service is never shown as a
listing without the signed event behind it. That keeps a compromised or
mistaken feed service from inventing products or prices.

Today's code already has the mechanism in a fixed form: the catalog reads from
"following", a curated seed list, or both, and resolves the seller set in
`resolvePerspectiveAuthorPubkeys`. `CatalogSource` generalises that, with the
three existing modes becoming built-in sources.

## Shape inside each module

Guidance, not a rule enforced by tooling.

A `protocol/` module usually has these files, or folders of the same names
once a module is large (`rules/quotes.ts`, `rules/zones.ts`):

| File       | Holds                                                 |
| ---------- | ----------------------------------------------------- |
| `model.ts` | types and validation schemas                          |
| `rules.ts` | pure decisions and calculations                       |
| `codec.ts` | converting to and from signed network events          |
| `index.ts` | the folder's public names; nothing else is importable |

An `engine/` workflow usually has:

| File         | Holds                                             |
| ------------ | ------------------------------------------------- |
| `machine.ts` | pure state transitions: state plus event to state |
| `effects.ts` | the calls to ports that a transition asks for     |
| `index.ts`   | the workflow's public names                       |

The `index.ts` rule is firm: a folder's index is the only way in. The
`machine.ts` / `effects.ts` split is applied first to checkout and order
acceptance, where it pays for itself, and to other workflows as they are
touched.

## Rules the tooling enforces

- **Boundaries.** `protocol` imports nothing internal. `engine` imports
  `protocol` only. `engine/shop` and `engine/merchant` never import each
  other; what both need lives in `engine/messaging`, `account`, `wallet` or
  `runtime`. Apps and `ui` import only core's public entry points. `ui` imports no
  storage, relay or wallet code.
- **No import cycles**, runtime or type-level.
- **Size ratchet.** No file over 500 lines may grow, and no new file may
  exceed 500 lines without an owner override. Existing large files shrink as
  they are worked on; there is no deadline to split them.
- **Public API snapshot** for `sdk` and `react`, so every change to the
  surface is a visible diff.
- **No environment reads below `apps/`.**
- **Relay policy.** Only audited transports open network connections; the
  existing `relay:check` carries over.

## Design decisions

- **Config first, client object later.** The first step is a single
  `configure(config)` call that takes configuration out of the environment;
  core's `react/` hooks are the public surface while that is true. The end
  state is `createConduitClient(config)` as the composition root, with the
  module-level singletons removed as each area moves behind it. Core has
  module-level state in many places today, so this is the last structural
  change, not the first.
- **One allowed piece of state in `protocol`.** Pure parsers rely on a table
  of events whose signatures have already been verified. That table lives in
  `protocol/kernel` and is the only module-level state `protocol` may hold,
  until parsers take a verified-event type instead.
- **Storage is one repository per record type**, each exposing one method per
  atomic operation.
- **The database schema restarts at version 1.** Existing users' data does not
  need to carry over, so the 32 historical versions are not kept.
- **Publishing goes through one outbox.** A workflow records its intent
  durably, then the runtime delivers and retries it.
- **Money paths are append-only and idempotent.**
- **Payment status comes from proof or from a signed merchant confirmation,
  and the two are recorded differently.** A buyer's app can never mark an
  order paid. A merchant can confirm payment by hand, which today's code
  allows with no wallet proof; that stays possible but is a setting, and the
  record shows which kind of confirmation it was.
- **Failures are typed.** Every public call returns either a value or an error
  with a stable code and a plain message.
- **App identity is configuration.** Core never assumes it is running inside a
  first-party app.
- **Nostr library is `nostr-tools`.** NDK is removed.
- **Payments are Lightning invoices, NWC and WebLN.** There is no built-in
  wallet; users connect their own.

## Publishing and upgrades

- `@conduit/core` is built and published with semantic versions. Today it is
  private and exports raw source; that changes before the first template ships.
- A breaking change to `sdk` or `react` is a major version and shows in the
  API snapshot diff.
- Templates pin a core version. Upgrading is a version bump plus whatever the
  release notes list.
- `ui` is published for the first-party apps. Templates do not depend on it:
  they carry their own components so the look can be changed freely.

## Templates and the assistant contract

A template is three things, all required:

1. A small app on the published core: routes, components, `config.ts`.
2. **`AGENTS.md`**: the instructions a coding assistant follows. It lists the
   hooks and client calls available, shows how to make each kind of change
   (add a screen, change a policy, add a custom feed), and states what must not
   be done (no direct relay or storage access, no marking orders paid, no
   editing `node_modules`).
3. A scenario test the assistant can run to confirm buying and selling still
   work after its changes.

### The default relay is a required setting

Orders and order updates are NIP-17 private messages. A person can only
receive them after publishing a signed list of the relays they read private
messages on (kind 10050). Core sets that list up for buyers and merchants who
do not have one, pointing at the app's default relay, so there is always a
common place where the two sides can reach each other.

That makes the default relay something an app cannot run without:

- The template reads it from the environment (`VITE_DEFAULT_RELAY_URL`, one
  `wss://` URL) and passes it to core as `network.defaultRelay`.
- Core refuses to start when it is missing, with a message that names the
  variable. There is no built-in fallback relay in a template build.
- `AGENTS.md` states this in its setup section, and the template's
  `.env.example` carries the variable.

The template is done when a person with no knowledge of core can ask an
assistant for a storefront with different branding, a different checkout
policy and a custom feed, and get a working app without core changing.

## Testing

| Layer                     | Test type                                                              |
| ------------------------- | ---------------------------------------------------------------------- |
| `protocol`                | fast unit tests with plain inputs and outputs                          |
| `engine`                  | workflow tests against fakes, including failure and recovery paths     |
| `platform-web`, `wallets` | contract tests: every implementation passes the same suite as its fake |
| whole system              | scenario tests: buyer and merchant clients against an in-memory relay  |
| `apps`, `templates`       | a few browser tests per critical path                                  |

## What to keep from today

- The signed-event admission checks.
- The store-interface-plus-Dexie-class pattern.
- The outbox tables for publishing.
- The relay policy and dependency-cycle checks in CI.
- The single-relay isolation mode used for local end-to-end tests.

## Size of the job

Measured on `delete-forward` at `7a00d988`: core is about 100,000 lines, of
which under 7% is free of I/O today. After splitting, `protocol` is expected
to be about a third of core and `engine` slightly larger. Roughly 40,000 lines
of logic sit outside core, in the two apps and `ui`. Five files stand between
most of core and purity because nearly everything imports them: `config.ts`,
`relay-settings.ts`, `nip89.ts`, `verified-public-event.ts` and
`lightning.ts`.

## How today's code maps onto it

| Today                                                                   | Blueprint                                                                          |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `packages/core/src/protocol` (about 130 files in one flat folder)       | split between `protocol/*` (rules) and `platform-web/relay`, `storage-dexie` (I/O) |
| `apps/*/src/lib`                                                        | `engine/shop` and `engine/merchant`; policy choices to app config                  |
| Sequencing inside `checkout.tsx` and the `orders.tsx` screens           | `engine/*/machine.ts`                                                              |
| `packages/core/src/wallets`                                             | `wallets/`                                                                         |
| `packages/core/src/hooks` and `context`                                 | `react/`                                                                           |
| `packages/core/src/db`                                                  | `platform-web/storage-dexie`                                                       |
| `packages/core/src/schemas/index.ts`                                    | each module's `model.ts`                                                           |
| `packages/core/src/config.ts` (reads environment, holds relay defaults) | typed config passed by the app; defaults exported as presets                       |
| Business logic inside `packages/ui` (wallet and relay settings screens) | `engine/account`, `engine/wallet`; components stay in `ui`                         |
| `scripts/ci`                                                            | `tools/`                                                                           |

The file-by-file version of this table, with each piece of logic sorted into
its tier, is the restructure map.

## Out of scope

Removed from the codebase and not planned: the Spark wallet, event markets,
the Quantum Router, the address gateway and other Cloudflare Workers, live
presence, supplier revenue splits, and NDK.
