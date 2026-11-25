# core-commerce

Nostr commerce on Lightning: a shared commerce library (`@conduit/core`) and
two starter projects built on it, a **shop** (shoppers browse signed listings,
order over encrypted Nostr messages and pay over Lightning) and a **seller
app** (sellers publish products, handle orders, invoices, shipping and
messages). Each starter is meant to be opened with a coding assistant and
changed freely, without touching the commerce logic.

## Status (2026-11-25)

**Private and pre-release. Not for production use by others yet.**

- `@conduit/core` is **not published to npm**. The templates carry their own
  built copy of core (see "Start a shop or seller app" below), so nothing
  needs npm today.
- Verified on 2026-11-25 with real Lightning payments on a local relay, both
  for Conduit's apps and for a generated shop and seller pair: pay at
  checkout, merchant invoice confirmed automatically by the seller's wallet,
  stock reserved and returned on accept, cancel and reopen, ship and complete.
- Open defects and their status are in
  [`docs/architecture/known-issues.md`](docs/architecture/known-issues.md).
  More bug fixing and a security review come before any npm release.
- `apps/` still holds Conduit's own shop (`apps/market`) and seller app
  (`apps/merchant`); the templates are generated from them for now (see
  "Roadmap").

## Layout

| Path                | What it is                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| `packages/core`     | `@conduit/core`: protocol, order and payment logic, storage, wallets, React hooks.                        |
| `packages/ui`       | Shared component kit used by the apps (copied into each generated project as `src/ui/`).                  |
| `apps/market`       | Conduit's shop. Source of the shop template until the inversion.                                          |
| `apps/merchant`     | Conduit's seller app. Source of the seller template until the inversion.                                  |
| `templates/shop`    | What makes a generated shop generic: settings, `AGENTS.md`, README, neutral branding, legal placeholders. |
| `templates/sell`    | The same for the seller app.                                                                              |
| `scripts/templates` | The generators (`create_shop.ts`, `create_sell.ts`) and `check_template.ts`.                              |
| `tests`             | Unit, scenario and browser tests.                                                                         |
| `docs/architecture` | How the code is organised, decisions, known issues and the hand-off notes.                                |

## Start a shop or seller app

Requires [Bun](https://bun.sh) 1.4 or later. Clone this repository once,
then generate a standalone project outside it:

```sh
bun install
bun scripts/templates/create_shop.ts ../my-shop      # a shop
bun scripts/templates/create_sell.ts ../my-seller    # its seller app
```

Each generated project is self-contained: core is included, built, in
`vendor/conduit-core/`, so it installs and builds without npm and without
this repository. Open it and read its `README.md` and `AGENTS.md` (the guide
for coding assistants: store settings, where the branding lives, recipes and
hard rules). A shop and a seller app pair up through their store settings
(`app.sellerAppUrl` in the shop, `app.shopUrl` in the seller app) and a
shared relay; both `AGENTS.md` files explain how.

To pick up a newer core later, generate again and move your changes across.
That step goes away once core is published.

## Work on this repository

```sh
bun install
bun run relay:local:start      # local relay on ws://127.0.0.1:7777
bun run dev:mock               # both apps, mock mode, local relay, no real money
```

Checks:

```sh
bun run typecheck && bun run lint && bun test
bun run test:browser           # Playwright
bun run template:check         # generates both templates, builds them, scans for leftover branding
bun run api:check              # public API of @conduit/core unchanged (bun run api:update to accept a change)
bun run boundaries:check && bun run cycles:check
```

Rules that apply to every change and every test:

- Payment and order tests run on a local relay only. Never publish test data
  to a public relay; a deletion request does not remove an event from relays.
- Wallet connection strings (NWC) and private keys are secrets: never in the
  repository, logs, issues or notes.
- Never bypass the pre-commit hook.

## Roadmap

1. Fix the defects found in the 2026-11-25 paid run (in progress).
2. **Invert the template source:** the screens move into `templates/shop`
   and `templates/sell`, which become the source; Conduit's shop and seller
   app become those templates plus Conduit's settings and branding, kept on a
   separate branch; `apps/` leaves `main`.
3. Repeat the real-payment run after the inversion.
4. Rename the protocol tag names that still say "conduit" (for example
   `conduit_shipping_table`) once, in core: write the new names, read old and
   new.
5. Security review and bug fixing, then publish `@conduit/core` to npm, and
   possibly the two templates as their own template repositories.

## More

- [`docs/architecture/handoff.md`](docs/architecture/handoff.md): current state and next steps in detail.
- [`docs/architecture/blueprint.md`](docs/architecture/blueprint.md): the target layout and the template contract.
- [`docs/architecture/decisions-log.md`](docs/architecture/decisions-log.md): decisions with dates.
- [`SECURITY.md`](SECURITY.md): reporting security issues.

## License

MIT, see [`LICENSE`](LICENSE). The Conduit name and logos are not covered by
the license; see [`TRADEMARKS.md`](TRADEMARKS.md).
