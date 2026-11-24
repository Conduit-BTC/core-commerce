# Conduit shop

A Nostr storefront you can rebrand and change, by hand or by asking a coding
assistant. Shoppers browse signed listings from independent sellers, order
over encrypted Nostr messages and pay over Lightning.

This project was generated from the Conduit buyer app. The commerce logic is
in `@conduit/core`, shipped built in `vendor/conduit-core/`; the screens and
the component kit (`src/ui/`) are yours to change.

## Start

```sh
bun install
cp .env.example .env     # set VITE_DEFAULT_RELAY_URL
bun run dev              # http://localhost:3000
```

To try it without real money, run `bun run relay` and `bun run dev:mock`
with `VITE_E2E_RELAY_URL=ws://127.0.0.1:7777` in `.env`, then
`bun run sample-product`. `bun run check` typechecks and builds; `dist/` is
a static site.

Store settings (name, product source, checkout flows, guest checkout, tips)
are in `shop.config.ts`. `AGENTS.md` is the guide for coding assistants and
the most complete description of the project: settings, where branding
lives, recipes and rules.

## Known limits

- The checkout and orders screens (`src/routes/checkout.tsx`,
  `src/routes/orders.tsx`) are display code over core hooks; the payment and
  order logic is in core. Their text and layout can be changed; the hook
  calls, their order and the send, pay and recovery actions must not be
  (`AGENTS.md` says which).
- Sellers use the Conduit seller app; it is not part of this project.
- New private inboxes are on your default relay (`VITE_SECOND_INBOX_RELAY_URL`
  adds a second). The Conduit relays built into core still carry product
  listings, profiles, the inbox lists themselves and messages for inboxes
  on those relays.
- Some text keeps the Conduit name whatever `app.name` says: the About page,
  the legal pages, the tip entry (tips go to the Conduit project) and
  messages that come from core. The legal pages are Conduit's own terms and
  privacy policy; a store must replace them with its own.
- No lockfile is shipped; `bun install` resolves the newest versions the
  ranges in `package.json` allow.
