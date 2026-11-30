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
- The templates are the source of the screens (since 2026-11-25). Conduit's
  own shop and seller app are the templates plus the `conduit/` overlay
  (`bun scripts/conduit/make_apps.ts <dir>` writes them). To build them, run
  `bun run build:packages`, then `bun run conduit:build`: it writes them into
  `apps/` (generated, ignored by git) and builds `apps/market/dist` and
  `apps/merchant/dist`. The former `apps/` folder is kept on the
  `apps-archive` branch.

## Layout

| Path                | What it is                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| `packages/core`     | `@conduit/core`: protocol, order and payment logic, storage, wallets, React hooks.                             |
| `packages/ui`       | Shared component kit (copied into each generated project as `src/ui/`).                                        |
| `templates/shop`    | The shop: screens, generic store settings, `AGENTS.md`; `standalone/` holds its generated-project build files. |
| `templates/sell`    | The seller app, laid out the same way.                                                                         |
| `conduit/`          | What makes Conduit's own shop and seller app differ from the templates (settings, branding, legal pages).      |
| `scripts/templates` | The generators (`create_shop.ts`, `create_sell.ts`) and `check_template.ts`.                                   |
| `scripts/conduit`   | `make_apps.ts` writes Conduit's apps, `build_apps.ts` builds them, `check_apps.ts` checks them.                |
| `tests`             | Unit, scenario and browser tests.                                                                              |
| `docs/architecture` | How the code is organised, decisions, known issues and the hand-off notes.                                     |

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
VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 bun run dev:mock   # shop (3000) and seller app (3001), mock mode, no real money
```

`VITE_E2E_RELAY_URL` keeps every read and write on the local relay; without
it, mock mode still uses the relays the templates are configured with. Each
template also needs `VITE_DEFAULT_RELAY_URL` in its `.env` (see its
`.env.example`).

Checks:

```sh
bun run typecheck && bun run lint && bun test
bun run test:browser           # Playwright
bun run template:check         # generates both templates, builds them, scans for leftover branding
bun run conduit:check          # Conduit's overlay still applies cleanly to the templates
bun run conduit:build          # builds Conduit's apps (after bun run build:packages); not run in CI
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

Done on 2026-11-25: the defects from that day's paid run, and the inversion
(the templates became the source; `apps/` moved to the `apps-archive`
branch). Next:

1. Repeat the real-payment run after the inversion (Conduit's apps from
   `make_apps.ts`, and a generated shop and seller pair).
2. Rename the protocol tag names that still say "conduit" (for example
   `conduit_shipping_table`) once, in core: write the new names, read old and
   new.
3. Security review and bug fixing, then publish `@conduit/core` to npm, and
   possibly the two templates as their own template repositories.

## More

- [`docs/architecture/handoff.md`](docs/architecture/handoff.md): current state and next steps in detail.
- [`docs/architecture/blueprint.md`](docs/architecture/blueprint.md): the target layout and the template contract.
- [`docs/architecture/decisions-log.md`](docs/architecture/decisions-log.md): decisions with dates.
- [`SECURITY.md`](SECURITY.md): reporting security issues.

## License

MIT, see [`LICENSE`](LICENSE). The Conduit name and logos are not covered by
the license; see [`TRADEMARKS.md`](TRADEMARKS.md).
