# Nostr shop

A Nostr storefront you can rebrand and change, by hand or by asking a coding
assistant. Shoppers browse signed listings from independent sellers, order
over encrypted Nostr messages and pay over Lightning.

This project was generated from a Nostr buyer app. The commerce logic is in
`@conduit-markets/core`, an npm package; the screens and the component kit
(`src/ui/`) are yours to change.

## Start

```sh
bun install
cp .env.example .env     # optional settings; relays: shop.config.ts
bun run dev              # http://localhost:3000
```

The dev server answers on this machine only. To open it from another device
on your network (a phone, say), run `bun run dev --host`.

To try it without real money, run `bun run relay` and `bun run dev:mock`
with `VITE_E2E_RELAY_URL=ws://127.0.0.1:7777` in `.env.mock.local`, then
`bun run sample-product`. `bun run check` typechecks and builds; `dist/` is
a static site.

Store settings (name, public address, seller app address, client tag,
product source, checkout flows, guest checkout, tips) are in
`shop.config.ts`. `AGENTS.md` is the guide for coding assistants and the most
complete description of the project: settings, where branding lives, recipes
and rules.

## Known limits

- The checkout and orders screens (`src/routes/checkout.tsx`,
  `src/routes/orders.tsx`) are display code over core hooks; the payment and
  order logic is in core. Their text and layout can be changed; the hook
  calls, their order and the send, pay and recovery actions must not be
  (`AGENTS.md` says which).
- Sellers use a separate seller app, not part of this project; the seller
  template is its counterpart. Set
  `app.sellerAppUrl` so the order notification a seller receives links to
  it.
- The relays are `network` in `shop.config.ts`: by default one relay,
  `network.defaultRelay`, does every job. New private inboxes are on it
  (`VITE_SECOND_INBOX_RELAY_URL` adds a second).
- The terms of service and privacy policy pages are placeholders. A store
  must publish its own before taking orders: replace
  `src/routes/terms-of-service.tsx` and `src/routes/privacy-policy.tsx`.
- The curated seller list (`src/data/market-merchants.json`) is empty, so a
  visitor who is not signed in sees no products until you fill it (see
  "Fill the curated seller list" in `AGENTS.md`).
- Tips are off. To turn them on, give the recipient's Lightning address and
  Nostr public key in the `tips` settings (see `AGENTS.md`).
- `bun.lock` is shipped, so `bun install` installs the versions this
  template was tested with; `bun update` moves to newer versions within the
  ranges in `package.json`.
