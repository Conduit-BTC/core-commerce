# Seller template (`templates/sell`), the counterpart of the shop template

Work in `/home/exedev/github/conduit/core-commerce-analysis/core-commerce`
on the branch `sell-template` (already checked out, cut from `main` at
`0711b681`). You never commit, push, stash, reset or switch branches; never
start dev servers or relays (building and running scripts is fine); never
spawn agents; never run `api:update`; never download or run packages that
are not installed. `docs/architecture/` is mine: do not edit it.

## Goal (owner, 2026-11-24: "Make a seller template, we must have it")

`bun scripts/templates/create_sell.ts <dir>` generates a standalone seller
app project from `apps/merchant`, exactly as `create_shop.ts` generates the
shop from `apps/market`: same layout, same rules, same checks. Someone opens
it with a coding assistant, reads `AGENTS.md`, and vibe-codes their own
seller app on top of core without touching core.

Read first: `scripts/templates/create_shop.ts`, `scripts/templates/check_shop.ts`,
`templates/shop/` (all files, `AGENTS.md` especially), `apps/market/shop.config.ts`,
`apps/merchant/src/env.ts`, `docs/architecture/blueprint.md` ("Templates and
the assistant contract"), the last rows of `docs/architecture/decisions-log.md`
(branding rulings), and commit `b4b5857f` (how the shop template was made
generic).

## Owner rulings that apply

- **Template only.** `apps/merchant` keeps Conduit's identity and behaviour
  exactly (name, links, logo, legal text, `index.html` meta, d-tags). Only
  the generated seller project is generic.
- Generic store identity: name "My Shop", no URLs until the owner sets them,
  neutral logo and icons, `index.html` title/meta from the store name,
  placeholder Terms and Privacy pages; Conduit's legal texts are not copied.
- `relay.conduit.market` stays a default relay. Code names (`@conduit/core`,
  `vendor/conduit-core`, types, database names, Nostr wire names shared with
  the shop) stay.
- Core logic does not change: no behaviour change in `packages/core`.

## Build

1. **Share the generator.** Move what `create_shop.ts` and `check_shop.ts`
   do into shared code parameterised by template (app dir, overlay dir,
   left-out lists, config file name, package name), and keep
   `create_shop.ts` producing byte-identical output to today (prove it:
   generate before and after, `diff -r`). Add `create_sell.ts` and make
   `bun run template:check` build and scan **both** templates (or add
   `template:check:sell` and chain them; one command must cover both).
2. **A store-settings file for the merchant app,** like
   `apps/market/shop.config.ts`: move the `settings` (the `app` block with
   Conduit's values, and any other store settings the merchant app passes)
   out of `apps/merchant/src/env.ts` into `apps/merchant/sell.config.ts`
   (or a better name; say which), imported by `env.ts`. The apps' resolved
   config must not change (add/extend a test in `tests/store-identity.test.ts`
   that the merchant app's settings still equal Conduit's).
3. **`templates/sell/` overlay:** `sell.config.ts` with generic values and
   comments (store name, `shopUrl` = the owner's storefront, so share links
   and order notices point there, `sellerAppUrl` = this app's own address),
   `index.html` + `vite.config.ts` filling the head from the store name (as
   the shop does), `package.json` (name `my-shop-seller` or similar),
   `tsconfig.json`, `tailwind.config.js`, `.env.example`, `.gitignore`,
   neutral `public/` logo and icons and manifest, placeholder
   `src/routes/privacy-policy.tsx` and `terms-of-service.tsx`, and a
   sample-data script if the shop has one that also makes sense here.
4. **`AGENTS.md` for the seller template**, same structure and tone as the
   shop's, covering the seller's work: products and stock, publishing,
   orders (accept, invoice, confirm payment, ship, complete, cancel/reopen
   and what that does to stock), messages, shipping settings, wallet
   connection and automatic payment confirmation, network settings. List
   the hooks and core calls the merchant screens use (from the code, not
   invented), the store settings table, how to make each kind of change, and
   the hard rules (no direct relay or storage access, never mark an order
   paid without evidence, never edit `vendor/`, test on a local relay only,
   never publish test data to public relays, NWC connection strings are
   secrets). Plus `README.md`. Describe how the seller app and a shop
   template pair up (the shop's `sellerAppUrl` ↔ the seller's `shopUrl`).
5. **Left out of the seller project:** test fixtures, monorepo-only env
   modes and build files, anything else the shop generator leaves out for
   the same reasons. Keep the mock-mode local relay script.
6. **Only public entry points.** The generated project may import only
   what `packages/core/package.json` exports (the root and its listed entry
   points). If `apps/merchant` imports a non-exported path, fix the import
   to a public one; if none exists, list it in the report (do not add
   names to the root; I decide on `api:update`).
7. **Brand scan** for the seller project with the same allowlist, also over
   its vendored core and built bundle. Show it fails on a seller project
   generated before step 3's overlay (fail-before) and passes after.

## Checks (repo root)

```
/home/exedev/core-commerce-tools/gate.sh fast
bun run template:check            # both templates
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; api 605 unchanged; boundaries not above 310. Also: generate a
seller project into a scratch dir outside the repo, `bun install` from its
vendored core only (as `template:check` does), `bun run build` and its
typecheck inside it.

## Report

Generator changes (shared module, byte-identical shop proof), the merchant
settings file, overlay files, `AGENTS.md` outline, left-out lists, imports
fixed or missing from the public API, brand scan fail-before/after, test
changes, gate and template:check tails, anything unsure.
