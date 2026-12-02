# @conduit-markets/core

Nostr commerce on Lightning: product listings, private orders over
encrypted Nostr messages, Lightning payments and wallets (NWC), browser
storage and React hooks. It is the commerce logic behind the shop and seller
app templates in [core-commerce](https://github.com/Conduit-BTC/core-commerce).

**Pre-release (0.x, dist-tag `next`).** The API can change between minor
versions.

## Install

```sh
bun add @conduit-markets/core@next      # or: npm install @conduit-markets/core@next
```

`react` and `@tanstack/react-query` are peer dependencies. The package is
built for the browser, consumed through a bundler such as Vite (or by Bun):
its files use extensionless relative imports, which plain Node ESM does not
resolve. Bun 1.3.5 or later, or Node 20 or later for the build tooling.

## Configure

Core reads no environment and names no relay or service of its own. Hand it
your settings once, first thing in your entry file; every read of the
configuration throws until then.

```ts
import { configure, defineConduitConfig } from "@conduit-markets/core/config"

configure(
  defineConduitConfig({
    app: { name: "My Shop" },
    network: { defaultRelay: "wss://relay.example.com" },
  })
)
```

`defineConduitConfig` checks every value and throws with a message naming
the setting that is not allowed. The settings, with their defaults, are
described in
[docs/CONFIGURATION.md](https://github.com/Conduit-BTC/core-commerce/blob/main/docs/CONFIGURATION.md);
the templates' `shop.config.ts` and `sell.config.ts` write every one out.

After that, import what you need from the root entry
(`@conduit-markets/core`): protocol helpers, order and payment workflows,
wallet and sign-in hooks. The repository's
[README](https://github.com/Conduit-BTC/core-commerce#readme) and the
templates' `AGENTS.md` describe the pieces.

## License

MIT, see `LICENSE`. The Conduit name, logos and branded app identities are
not licensed under it; see
[TRADEMARKS.md](https://github.com/Conduit-BTC/core-commerce/blob/main/TRADEMARKS.md).
