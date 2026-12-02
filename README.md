# core-commerce

Nostr commerce on Lightning: a shared commerce library
(`@conduit-markets/core`) and two starter projects built on it, a **shop** (shoppers browse signed listings,
order over encrypted Nostr messages and pay over Lightning) and a **seller
app** (sellers publish products, handle orders, invoices, shipping and
messages). Each starter is meant to be opened with a coding assistant and
changed freely, without touching the commerce logic.

## Status (2026-12-02)

**Private and pre-release. Not for production use by others yet.**

- `@conduit-markets/core` 0.1.0 is packaged for npm (dist-tag `next`) but
  **not published yet**. Generated projects depend on it from the npm
  registry, so they install once it is published; until then
  `bun run template:check` installs the packed tarball in its place (see
  "Publish core" below).
- The template inversion and 25 batches of fixes were merged on 2026-12-01
  (#30 to #68, merge commit `591c43ba`). The templates are the source of the
  screens; Conduit's own shop and seller app are the templates plus the
  `conduit/` overlay. The former `apps/` folder is kept on the
  `apps-archive` branch, and the stacked branches are kept for reference.
- Batches 26 to 31 were merged on 2026-12-01 and 2026-12-02 (#72, #74, #75,
  and #82, which carried #76 to #78). They close every open item from the
  restructure. Batch 30 is the first database upgrade (version 2): a tab
  left open on an older version shows "This page was updated in another
  tab", and the profile cache keeps the newest 5,000 profiles. Dependency
  pins #79 and #81 keep `bun audit` clean.
- Verified with real Lightning payments on a local relay:
  - 2026-11-30, Conduit's apps: pay at checkout with a connected wallet, an
    outside-wallet payment reported by the buyer, order first, cancel and
    reopen, ship and complete.
  - 2026-12-01, a generated shop and seller pair with LNbits wallets: order
    first, the seller's invoice confirmed paid automatically by the seller's
    wallet, stock set aside on accept and returned on cancel.
  - Every batch since runs the same order flow on a local relay with a
    regtest invoice (stock 5 → 3).
- Acceptance checks every order line against the signed listing price
  (Devin's #59, ported in batch 24). The automatic payment check confirms
  only invoices the seller created from their receiving wallet, which the
  seller can send only after accepting the order.
- Open items:
  - [`docs/architecture/known-issues.md`](docs/architecture/known-issues.md):
    63 open, 2 waiting for an owner decision.
  - [`docs/architecture/money-path-findings.md`](docs/architecture/money-path-findings.md):
    33 open, none waiting for a decision.
  - Both have summary tables at the top. The owner decided 16 open questions
    on 2026-12-02 ([`decisions-log.md`](docs/architecture/decisions-log.md));
    11 of them are work, listed as "Decided:" rows.
  - More fixes and a security review come before any npm release.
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
builds without this repository. It cannot install before that version is
published.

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
`prepack`):

```sh
cd packages/core
npm publish --dry-run --tag next   # check the file list first
npm publish --tag next             # needs an npm login with publish rights to @conduit-markets
cd ../.. && bun run template:lock  # re-lock the templates against the published version, then commit both bun.lock files
```

If a publish fails after packing, `bun scripts/support/pack_core.ts restore`
puts the monorepo `package.json` back.

## Roadmap

Done by 2026-12-02: the inversion (the templates became the source;
`apps/` moved to the `apps-archive` branch), real-payment runs for both
Conduit's apps and a generated pair, Devin's review of the whole stack, the
price binding at acceptance, every restructure item (batches 26 to 31), the
first database upgrade, and the owner's 16 decisions of 2026-12-02. Next,
each batch is one PR off `main`, with an order run on a local relay:

1. **Batch 32, money and orders:**
   - no second invoice while the first can still be paid (D1);
   - a failed automatic "paid" message is retried as saved (D4);
   - the wallet's own code on the "unclear" payment screen (D3);
   - no price quote in order messages (D5);
   - Orders says why a payment retry was blocked.
2. **The money-path checklist** (`money-path-findings.md`, 30 items after
   batch 32), in three batches:
   - the buyer's payment record (13): every write that can mark an order
     paid, or change who may pay it, checks its claim, its state and its
     evidence;
   - acceptance, inventory and what counts as paid (12): stock rows,
     untracked stock, dropped publish and payment errors, order roles and
     status, message checks, the invoice module, shipping amounts, the
     published Lightning address;
   - the five untested areas: the seller's order message, the
     shipping-quote wire form, the order publishers and NIP-17 wrapping, the
     shipping-policy pricing path, and payment automation across tabs.
3. **Batch 33, shop and seller experience:**
   - a Discard button for an unsent order (D8);
   - a notice for a set-aside cart item (D9);
   - the empty shop explains where to add sellers, and the list takes `npub`
     keys (D10);
   - neutral tip wording (D11) and the tips note in the guide (D12);
   - Devin's checkout findings (a renamed item at the stock limit; the
     signer prompt during the profile read).
4. **Batch 34, infrastructure:** new projects ship with a lockfile (D15);
   Conduit's project names leave the deployment profiles (D16); the
   profile cache's pruning margin.
5. `known-issues.md` and `money-path-findings.md` updated once those
   batches merge; then the remaining open items, as small PRs off `main`.
6. Rename the protocol tag names that still say "conduit" (for example
   `conduit_shipping_table`) once, in core: write the new names, read old and
   new; then a real-payment run.
7. Security review, then publish `@conduit-markets/core` to npm, and possibly the two
   templates as their own template repositories.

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
