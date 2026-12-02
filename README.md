# core-commerce

Nostr commerce on Lightning: a shared commerce library
(`@conduit-markets/core`) and two starter projects built on it, a **shop** (shoppers browse signed listings,
order over encrypted Nostr messages and pay over Lightning) and a **seller
app** (sellers publish products, handle orders, invoices, shipping and
messages). Each starter is meant to be opened with a coding assistant and
changed freely, without touching the commerce logic.

## Status (2026-12-03)

**Private and pre-release. Not for production use by others yet.**

- The first release, `@conduit-markets/core` 0.1.0 (MIT), is on npm
  (published 2026-12-02 under the dist-tag `next`; npm also points `latest`
  at it, because a package's first version always gets `latest`). Generated
  projects install it from the npm registry. `bun run template:check` still
  installs the packed tarball of the repository's core, so it tests
  unpublished changes too (see "Publish core" below).
- Release scope (owner, 2026-12-02): only critical issues are fixed before
  0.1.0, and fixes froze at batch 34. The remaining known issues wait until
  after the release.
- Merged since the last status: batches 32 to 34 (#84, #88, #89), which carry
  out the owner's decisions of 2026-12-02; money-path batches 35 to 37 (#85
  to #87), which close the money-path checklist apart from the seven
  follow-ups they logged and one untested area (the payment automation
  hook's render and routes); and the configuration pass, its design (#90)
  and C1 to C5 (#91, #92, #94 to #96).
- Configuration, first pass: store settings, relays and endpoints, and
  integrator tuning (`advanced`) are typed keys, checked at start-up (a bad
  value stops the app with one error listing every bad key) and listed with
  their defaults and ranges in [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md)
  (generated). Core names no Conduit relay or host, and the component kit no
  Conduit wording; the templates name `relay.conduit.market` as their
  default relay in their config file; Conduit's own values live in the
  `conduit/` overlay.
- Bun 1.3.5 everywhere: CI, the `@types/bun` version (#93) and the
  development machine.
- The templates are the source of the screens; Conduit's own shop and
  seller app are the templates plus the `conduit/` overlay. The former
  `apps/` folder is kept on the `apps-archive` branch. Batch 30 was the
  first database upgrade (version 2): a tab left open on an older version
  shows "This page was updated in another tab".
- Verified with real Lightning payments on a local relay:
  - 2026-11-30, Conduit's apps: pay at checkout with a connected wallet, an
    outside-wallet payment reported by the buyer, order first, cancel and
    reopen, ship and complete.
  - 2026-12-01, a generated shop and seller pair with LNbits wallets: order
    first, the seller's invoice confirmed paid automatically by the seller's
    wallet, stock set aside on accept and returned on cancel.
  - Every batch since runs the same order flow on a local relay with a
    regtest invoice (stock 5 → 3); the packaging PR ran it on a pair
    installed from the packed core.
- Acceptance checks every order line against the signed listing price, and
  the seller's checks take shipping only from the seller's signed shipping
  policy (C1); fixed per-listing and coordinated shipping are confirmed by
  the seller by hand in 0.1.0. The automatic payment check confirms only
  invoices the seller created from their receiving wallet, which the seller
  can send only after accepting the order.
- Open items:
  - [`docs/architecture/known-issues.md`](docs/architecture/known-issues.md):
    49 open, 5 waiting for an owner decision. Three of the open ones need a
    paid run.
  - [`docs/architecture/money-path-findings.md`](docs/architecture/money-path-findings.md):
    8 open, none waiting for a decision.
  - Both have summary tables at the top. The owner's decisions are in
    [`decisions-log.md`](docs/architecture/decisions-log.md).
- Conduit's apps are generated on demand: `bun run build:packages`, then
  `bun run conduit:build` writes them into `apps/` (ignored by git) and
  builds `apps/market/dist` and `apps/merchant/dist`. It refuses an
  output folder that is not empty: delete `apps/market` and `apps/merchant`
  before building again.

## Layout

| Path                | What it is                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| `packages/core`     | `@conduit-markets/core` (npm): protocol, order and payment logic, storage, wallets, React hooks.               |
| `packages/ui`       | Shared component kit (copied into each generated project as `src/ui/`).                                        |
| `templates/shop`    | The shop: screens, generic store settings, `AGENTS.md`; `standalone/` holds its generated-project build files. |
| `templates/sell`    | The seller app, laid out the same way.                                                                         |
| `conduit/`          | What makes Conduit's own shop and seller app differ from the templates (settings, branding, legal pages).      |
| `scripts/templates` | The generators (`create_shop.ts`, `create_sell.ts`) and `check_template.ts`.                                   |
| `scripts/conduit`   | `make_apps.ts` writes Conduit's apps, `build_apps.ts` builds them, `check_apps.ts` checks them.                |
| `tests`             | Unit, scenario and browser tests.                                                                              |
| `docs/architecture` | How the code is organised, decisions, known issues and the hand-off notes.                                     |
| `deploy/`           | Build profiles the Vite configs read (`scripts/vite/deployment_profile.ts`); nothing is deployed from CI.      |

## Use the templates

Requires [Bun](https://bun.sh) 1.3.5 or later (the version CI uses). A
store is two projects that work as one: a **shop** for shoppers and a
**seller app** for the seller. They meet on Nostr, so they need no server of
their own; each builds to a static site.

**1. Generate the two projects** (from a clone of this repository, into
folders outside it):

```sh
bun install
bun scripts/templates/create_shop.ts ../my-shop      # the shop
bun scripts/templates/create_sell.ts ../my-seller    # its seller app
```

Each generated project stands alone: it depends on `@conduit-markets/core`
from npm (the version in `packages/core/package.json`) and installs and
builds without this repository.

**2. Read the guides.** Open each project with your coding assistant and
start with its `AGENTS.md`: store settings, where the branding lives,
recipes, and the rules a change must keep. `README.md` is the short
version.
Every setting, with its default and range, is listed in
[docs/CONFIGURATION.md](docs/CONFIGURATION.md) (generated: `bun run config:doc`).

**3. Set the relay.** Each project names its default relay in plain sight:
`network.defaultRelay` in `shop.config.ts` / `sell.config.ts` (or
`VITE_DEFAULT_RELAY_URL` in `.env`, copied from `.env.example`). Use the
**same** `wss://` relay in both. It must accept NIP-17 private messages:
orders and updates travel there.

**4. Try it without real money first.** Mock mode keeps everything on a
local relay:

```sh
cd ../my-shop
bun install
bun run relay                 # terminal 1: local relay on ws://127.0.0.1:7777
# in both projects: echo VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 > .env.mock.local
bun run dev:mock              # terminal 2: the shop on http://localhost:3000
bun run sample-product        # terminal 3: one sample listing; open the page it prints

cd ../my-seller
bun install
bun run dev:mock              # the seller app on http://localhost:3001
```

Put `VITE_E2E_RELAY_URL` in `.env.mock.local`, not `.env`: Vite reads that
file only in mock mode, and outside mock mode the app stops at start-up
with "VITE_E2E_RELAY_URL is only allowed in Vite mock mode". The
sample product comes from a fresh seller key, so it is not in the shop's
product list; open the page `sample-product` prints. Sign in with throwaway
keys, never real ones (the shop's `AGENTS.md` shows how to make one).
Locally the two pair by port: shop on 3000, seller app on 3001.

**5. Set up the store in the seller app.** As the seller:

- **Profile**: name, picture and, for pay at checkout, a **Lightning
  address**. Without one the store is invoice-only: buyers send orders and
  the seller sends an invoice after accepting.
- **Wallets**: connect a wallet over Nostr Wallet Connect (NWC) that can
  create and look up invoices (`make_invoice`, `lookup_invoice`), and
  choose "Make default for merchant invoices" in its menu. Invoices the
  seller sends from it are confirmed paid automatically. (The "Wallets:
  Needs completion" badge only checks for a Lightning address; it does not
  block anything.)
- **Shipping**: at least one shipping rate for physical products.
- **Products**: publish listings. A shop lists the sellers in its curated
  list (`src/data/market-merchants.json`, empty in the template) and the
  sellers a signed-in shopper follows. For the live shop, add the public key
  of the seller account that publishes on your real relay (not a mock-mode
  test key: listings published in mock mode stay on the local relay).

**6. Pair and deploy.** Put the same `app` block (`app.name`,
`app.clientTag`, `app.shopUrl`, `app.sellerAppUrl`) in both settings files
(`shop.config.ts` and `sell.config.ts`), then `bun run check` and deploy
each `dist/` folder to a static host. Both apps use browser paths (for
example `/products/...` and `/orders?order=...`), so the host must serve
`index.html` for any path it has no file for (a "single-page app" fallback);
without it, direct product and order links return 404. With real money, use your own keys
and wallets, and test one small order end to end first.

To pick up a newer core later, update the dependency
(`bun add @conduit-markets/core@<version>`). A change to the templates
themselves still means generating again and moving your changes across.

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
bun run typecheck && bun run lint && bun test   # typecheck includes the test files
bun run test:browser           # Playwright
bun run template:check         # packs core, generates both templates, installs each from its lockfile with core from the tarball, builds them, scans for leftover branding
bun run template:lock          # after a dependency change: rewrites templates/*/standalone/bun.lock from the repository's bun.lock (core from npm once published, else the tarball), then checks
bun run conduit:check          # Conduit's overlay still applies cleanly to the templates
bun run conduit:build          # builds Conduit's apps (after build:packages; delete apps/market and apps/merchant to rebuild); not in CI
bun run api:check              # public API of @conduit-markets/core unchanged (bun run api:update to accept a change)
bun run boundaries:check && bun run cycles:check
```

Rules that apply to every change and every test:

- Payment and order tests run on a local relay only. Never publish test data
  to a public relay; a deletion request does not remove an event from relays.
- Wallet connection strings (NWC) and private keys are secrets: never in the
  repository, logs, issues or notes.
- Never bypass the pre-commit hook.

### Publish core

`packages/core/package.json` is written for the monorepo (its `exports`
point at `src`, and at `dist` under the `conduit-built` condition). When npm
packs it, `prepack` builds `dist` without source maps and writes the
published form, whose `exports` name `dist` only
(`scripts/support/pack_core.ts`); `postpublish` puts the monorepo form back.
Publish with npm, not `bun publish` (Bun reads `package.json` before
`prepack`).

**Release steps.** Raise `version` in `packages/core/package.json` and add
the entry to `packages/core/CHANGELOG.md` in a PR, merge it, then publish
with the **Publish core** workflow (`.github/workflows/publish-core.yml`):
Actions → Publish core → Run workflow on `main`, choosing the dist-tag
(`next` until 1.0). The run waits for approval in the `npm-publish`
environment, runs the checks, refuses a version that is already on npm and
publishes with npm's trusted publishing (OIDC): no npm token exists
anywhere. Then re-lock the templates against the new version in a PR:

```sh
cd packages/core && npm publish --dry-run --tag next && cd ../..   # optional: the file list, locally
bun run template:lock   # after the publish: re-lock both templates, then commit both bun.lock files
```

**One-time setup, right before the first workflow release.** npm drops a
trusted-publisher setting that has not published within 48 hours of being
created, so create it only when a version is ready to go:

1. GitHub → repository Settings → Environments → New environment
   `npm-publish`; add yourself under "Required reviewers" and limit
   deployment branches to `main`.
2. npmjs.com → `@conduit-markets/core` → Settings → Trusted publishing →
   GitHub Actions: organization `Conduit-BTC`, repository `core-commerce`,
   workflow filename `publish-core.yml`, environment `npm-publish`, and
   allow `npm publish` (new settings allow only staged publishing unless
   `npm publish` is chosen; approving a staged version needs npm 2FA).
3. Run the workflow within 48 hours. The first successful run validates the
   setting.
4. Then, on the same Settings page, set Publishing access to "Require
   two-factor authentication and disallow tokens": trusted publishing keeps
   working, and no token, even one that bypasses 2FA, can publish.

The repository is private, so npm attaches no provenance statement; it
does once the repository is public.

0.1.0 was published by hand with a granular access token that had "Bypass
two-factor authentication" on (the registry refuses a token without it when
the account uses 2FA). npm removes direct publishing with such tokens around
January 2027; the workflow above replaces it.

If a publish fails after packing, `bun scripts/support/pack_core.ts restore`
puts the monorepo `package.json` back.

## Roadmap

Done by 2026-12-03: the inversion (the templates became the source;
`apps/` moved to the `apps-archive` branch), real-payment runs for both
Conduit's apps and a generated pair, Devin's review of the whole stack,
every restructure item (batches 26 to 31), the first database upgrade, the
owner's decisions of 2026-12-02 (batches 32 to 34), the money-path
checklist (batches 35 to 37), the configuration pass (C0 to C5), the
npm packaging, and `@conduit-markets/core` 0.1.0 on npm with both templates
locked to it. Next:

1. **Publishing setup**: the Publish core workflow is in place; the
   one-time setup (environment, npm trusted publisher, then disallow
   tokens) happens right before the next release (see "Publish core").
2. **Rename the protocol tag names** that still say "conduit" (for example
   `conduit_shipping_table`) once, in core: write the new names, read old
   and new; then a real-payment run.
3. **Security review.**
4. Then 1.0 under `latest`, and possibly the two templates as their
   own template repositories.
5. **The deferred known issues** (`known-issues.md`, `money-path-findings.md`):
   after 0.1.0, as small PRs off `main`, each with an order run on a local
   relay; the ones that need a paid run at the next paid run.

## More

- [`docs/architecture/known-issues.md`](docs/architecture/known-issues.md): open items, owner decisions and what each batch fixed (summary tables at the top).
- [`docs/architecture/money-path-findings.md`](docs/architecture/money-path-findings.md): payment and order risks found by the characterisation tests, with their status.
- [`docs/architecture/handoff.md`](docs/architecture/handoff.md): the hand-off notes from the restructure (2026-11-22 to 2026-11-24); history, not the current state.
- [`docs/architecture/blueprint.md`](docs/architecture/blueprint.md): the target layout and the template contract.
- [`docs/architecture/decisions-log.md`](docs/architecture/decisions-log.md): decisions with dates.
- [`SECURITY.md`](SECURITY.md): reporting security issues.

## License

MIT, see [`LICENSE`](LICENSE). The Conduit name and logos are not covered by
the license; see [`TRADEMARKS.md`](TRADEMARKS.md).
