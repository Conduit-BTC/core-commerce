# Make the shop template generic (triage items 10–12, owner rulings 2026-11-24)

Work in `/home/exedev/github/conduit/core-commerce-analysis/core-commerce`
(branch `restructure`, clean at `4b8f11e4`). You never commit, push, stash,
reset or switch branches; never start dev servers or relays; never spawn
agents; never run `api:update`; never download or run packages that are not
installed. Do not touch `/home/exedev/cc-dead` (another branch's worktree).
`docs/architecture/` is mine: do not edit it.

## Owner rulings (verbatim choices)

1. **Template only.** The first-party apps (`apps/market`, `apps/merchant`)
   keep Conduit: their name, `shop.conduit.market` / `sell.conduit.market`
   links, logo, `index.html` meta, legal pages and client tag must look and
   behave exactly as today. Only the generated template
   (`bun scripts/templates/create_shop.ts <dir>`) becomes generic.
2. **Relays:** keep `wss://relay.conduit.market` as a default relay, with a
   neutral label (today `fallbackName: "Conduit Marketplace Relay"` in
   `packages/core/src/config.ts`). A neutral label everywhere (apps included)
   is acceptable, since it is only a fallback when the relay gives no name;
   say which you did.
3. **Legal:** generic placeholder Terms and Privacy pages **in the template
   only** (short: "this store has not published its terms / privacy policy
   yet; the store owner must replace this page", and where to edit it). The
   apps keep Conduit's legal text. Conduit's legal files
   (`packages/ui/src/legal/versions/*`, `ProductLegalVersion.ts`) stay in the
   repo but must not reach the template.
4. **Code names stay:** `@conduit/core`, `@conduit/ui`, `vendor/conduit-core`,
   type and function names (`ConduitConfig`, …), browser database and lock
   names (`conduit-commerce`, `conduit-local-key`, …) do not change. What a
   shopper sees and what the template's shop puts on Nostr events does. The
   curated catalog source value `"conduit"` becomes `"curated"`; keep
   accepting `"conduit"` wherever it can come from config or browser storage
   (an alias, so nobody's saved choice breaks).

## Design (shortest path; deviate only with a reason)

Brand values become store settings, with Conduit values set explicitly in
the apps' own config, and neutral defaults in core:

- Settings (in the existing `app` block of the config input in
  `packages/core/src/config.ts`, next to `app.name`): the shop's public URL,
  the seller app URL (may be empty: then no "manage in the seller app"
  link), and the Nostr client tag. Pick clear names. Core defaults: name
  `"My Shop"` (today `"Conduit"`), no URLs, a client tag derived from the
  name or a neutral constant. `apps/market/shop.config.ts` and the merchant
  app's config set today's Conduit values explicitly so the apps do not
  change. NIP-89 d-tag defaults (`conduit-market`, `conduit-merchant`):
  same treatment.
- Replace every hard-coded use with the setting: `protocol/kernel/app-links.ts`,
  `protocol/checkout/anon-zap-checkout.ts` (the `shop.conduit.market` text at
  ~88 and the `["client","conduit-market"]` tag at ~475),
  `protocol/checkout/anon-zap.ts:141` (receipt recognition: **money path**;
  the template must recognise receipts carrying its own tag; the apps must
  recognise exactly what they recognise today), `engine/shop/order-payment-service.ts:1794`
  (`app: "conduit-market"`), `engine/runtime/nip89-app-identity.ts`,
  `config.ts:144-145` (check what that host list does before changing it),
  `apps/market/src/routes/__root.tsx` (canonical / og URLs),
  `routes/$identityRef.tsx:474`, `routes/products/$productId.tsx:72`, the
  merchant order-notification link to `sell.conduit.market` (item 11).
  Where core code is pure (`protocol/`), pass the value in rather than
  reading config there, following how the layer already gets settings.
- "Market is using …" (`engine/wallet/wallet-payment-coordinator.ts:120,144`)
  and the ~40 messages in core that name Conduit (item 12): use the store
  name where the message is shown to a shopper and the name is reachable;
  otherwise neutral wording ("This shop", "the store"). For the apps the
  name is "Conduit", so wording that uses the name reads the same as today.
  Find them all: `grep -rIn "Conduit" packages/core/src packages/ui/src apps/market/src`
  and judge each (identifier vs. visible text).
- Template files (`templates/shop/` overlay and `scripts/templates/create_shop.ts`):
  - its own `shop.config.ts` with generic values (name "My Shop", no URLs,
    comments saying what to set), unless editing the copied one is simpler;
  - `index.html` titles and meta from the store name (a small
    `transformIndexHtml` in the template's `vite.config.ts` reading
    `shop.config.ts` is preferred over a second place to edit; og/canonical
    URLs only when the shop URL is set);
  - a generic logo/icons in place of Conduit's (simple neutral SVG; PWA
    icons: whatever is smallest that still builds and does not show
    Conduit's mark; check `public/` and the PWA manifest);
  - the placeholder legal routes, and the generator leaves Conduit's legal
    versions and `ProductLegalVersion.ts` out (add to the left-out lists
    with a reason) if nothing else in the template needs them;
  - the About page and the footer without Conduit;
  - `AGENTS.md` and `README.md`: drop every Conduit mention that is not a
    code name, document the new settings in the store-settings table
    (`AGENTS.md:104` area), remove the note at `AGENTS.md:133`.
- `scripts/templates/check_shop.ts`: add a brand scan of the generated
  project, **including** `vendor/conduit-core/dist`, that fails on visible
  Conduit branding: `/conduit/i` matches other than code names
  (`@conduit/`, `conduit-core`, `Conduit[A-Z]\w*`, `conduit[A-Z]\w*`,
  database/lock names, `relay.conduit.market`, the `"conduit"` source
  alias). List the allowed patterns explicitly so a reviewer can read them.
  It must fail on today's output (show that) and pass after.

## Tests

- Unit: config defaults (generic) and the explicit Conduit values in the
  apps' configs; the `"conduit"` → `"curated"` alias; anon-zap receipt
  recognition with a custom tag and with the apps' tag (fail-before for the
  custom tag).
- Existing tests that assert Conduit text: keep them passing by giving the
  test setup the Conduit config, not by weakening them. If one must change,
  list it with the reason.
- `bun run template:check` passes (it builds and scans a generated shop).

## Checks (repo root)

```
/home/exedev/core-commerce-tools/gate.sh fast
bun run template:check
bunx eslint <files you touched>
bunx prettier --check <files you touched>
```

Gate green; root API stays at 605 names unless a new name on the root is
unavoidable (say which and why; I run `api:update`); boundaries not above 318.

## Report

Settings added (names, defaults, where the apps set Conduit values); every
hard-coded site replaced (file:line); messages reworded (count, a few
examples); template files added/left out; the brand-scan allowlist and its
fail-before output; tests added/changed; gate and template:check tails;
anything you were unsure of, especially in anon-zap receipt matching.
