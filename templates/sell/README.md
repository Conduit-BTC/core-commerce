# Nostr seller app

A Nostr seller app you can rebrand and change, by hand or by asking a coding
assistant. A store owner publishes signed listings, keeps stock, receives
orders as encrypted Nostr messages, invoices and confirms payment over
Lightning, ships, and talks to buyers.

This project was generated from a Nostr seller app. The commerce logic is in
`@conduit/core`, shipped built in `vendor/conduit-core/`; the screens and the
component kit (`src/ui/`) are yours to change.

## Start

```sh
bun install
cp .env.example .env     # set VITE_DEFAULT_RELAY_URL (the same as your shop's)
bun run dev              # http://localhost:3001
```

The dev server answers on this machine only. To open it from another device
on your network (a phone, say), run `bun run dev --host`.

To try it without real money, run `bun run relay` and `bun run dev:mock`
with `VITE_E2E_RELAY_URL=ws://127.0.0.1:7777` in `.env.mock.local`, and sign in with a
throwaway key. `bun run check` typechecks and builds; `dist/` is a static
site.

Store settings (name, shop address, this app's address, client tag, tips,
the NIP-89 handler d-tag, an extra menu link) are in `sell.config.ts`.
`AGENTS.md` is the guide for coding assistants and the most complete
description of the project: settings, pairing with a shop, where branding
lives, what each screen uses from core, recipes and rules.

## Pairing with a shop

Buyers order in a shop, a separate storefront project made from the shop
template. Give both projects the same `app` settings (`name`, `clientTag`,
`shopUrl`, `sellerAppUrl`) and the same `VITE_DEFAULT_RELAY_URL`: the
shop's `sellerAppUrl` is this app's address, and this app's `shopUrl` is the
shop's. Orders reach this app either way; with matching settings the shop's
order notices link to this app's order page and are recognised here.

## Known limits

- The orders, products and payment screens are display code over core
  hooks; the order, payment and stock logic is in core. Their text and
  layout can be changed; the hook calls, their order and the order actions
  must not be (`AGENTS.md` says which).
- Stock reserved by accepting an order, and released by cancelling it, is
  recorded in this browser; use one device for order handling.
- Automatic payment checks run only while the app is open, with the
  receiving wallet connected.
- New private inboxes are on your default relay (`VITE_SECOND_INBOX_RELAY_URL`
  adds a second). The relays built into core still carry listings, profiles,
  the inbox lists themselves and messages for inboxes on those relays.
- The terms of service and privacy policy pages are placeholders. A store
  must publish its own before taking orders: replace
  `src/routes/terms-of-service.tsx` and `src/routes/privacy-policy.tsx`.
- Tips are off. To turn them on, give the recipient's Lightning address and
  Nostr public key in the `tips` settings (see `AGENTS.md`).
- No lockfile is shipped; `bun install` resolves the newest versions the
  ranges in `package.json` allow.
