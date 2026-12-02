# Changelog

## 0.1.0 (pre-release, dist-tag `next`)

The first published version of `@conduit-markets/core` (in the repository it
was `@conduit/core`). It is the commerce logic of the core-commerce shop and
seller app templates: listings, private orders over encrypted Nostr messages,
Lightning payments and wallets, browser storage and React hooks.

- Pre-release: not reviewed for production use by others yet, and the API
  can change in any 0.x version.
- Built JavaScript and type declarations only (`dist/`); no source maps.
- Configured by the app with `configure(defineConduitConfig({ ... }))` from
  `@conduit-markets/core/config`: store, catalog, checkout, tips, pricing,
  inventory, listing, shipping, browse, search, profile, messages, media,
  trust and network settings, each checked when the app starts. See
  [docs/CONFIGURATION.md](https://github.com/Conduit-BTC/core-commerce/blob/main/docs/CONFIGURATION.md).
