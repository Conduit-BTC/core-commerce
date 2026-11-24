# AGENTS.md: Conduit shop

Instructions for a coding assistant working in this project. Read all of it
before changing anything.

## What this is

A Nostr storefront: shoppers browse signed product listings from independent
sellers, keep a cart per seller, and send orders as encrypted Nostr messages;
payment is over Lightning (pay at checkout, or pay the seller's invoice after
ordering). It is the Conduit buyer app ("Conduit Market") as a standalone
project. Sellers use a separate seller app, which is not part of this project.

- React 19, TanStack Router (file-based routes) and TanStack Query, Vite,
  Tailwind CSS 4, TypeScript. Package manager and script runner: `bun`.
- All commerce logic (catalog reads, cart, checkout, orders, payments,
  messages, relays, browser storage, sign-in) is in `@conduit/core`, a built
  package in `vendor/conduit-core/`. You use it; you never change it.

## Run, build, check

```sh
bun install
cp .env.example .env          # then set VITE_DEFAULT_RELAY_URL
bun run dev                   # http://localhost:3000, real relays, real money
bun run check                 # route tree, typecheck, production build
```

| Command                  | What it does                                                     |
| ------------------------ | ---------------------------------------------------------------- |
| `bun run dev`            | Dev server on port 3000.                                         |
| `bun run dev:mock`       | Dev server in mock mode (no money moves; see below).             |
| `bun run relay`          | A local relay on `ws://127.0.0.1:7777`, data in `.local-relay/`. |
| `bun run sample-product` | Publishes one sample listing to the local relay only.            |
| `bun run routes`         | Regenerates `src/routeTree.gen.ts` from `src/routes/`.           |
| `bun run typecheck`      | `routes`, then `tsc --noEmit`.                                   |
| `bun run build`          | `typecheck`, then `vite build` into `dist/` (a static site).     |
| `bun run check`          | Same as `build`. Run it after every change; it must pass.        |
| `bun run preview`        | Serves `dist/`.                                                  |

### Environment (`.env`, never committed)

- `VITE_DEFAULT_RELAY_URL` (required): one `wss://` relay URL.
  `vite.config.ts` refuses to start or build without it. The app reads and
  publishes public data on it in addition to the relays built into core
  (the Conduit relays). A shopper who has no private inbox gets one on this
  relay, so the seller's order updates and messages reach them here; it
  must accept NIP-17 private messages. An inbox a shopper declared before
  is never changed.
- `VITE_SECOND_INBOX_RELAY_URL` (optional): one more `wss://` relay URL
  that new private inboxes list beside the default relay.
- Orders go to the seller's own inbox relays. The relays built into core
  still carry product listings, profiles, the inbox lists themselves (so
  each side can find the other's inbox) and messages for inboxes on those
  relays.
- `VITE_LIGHTNING_NETWORK`: `mainnet` (default), `signet`, `testnet` or
  `mock`. `.env.mock` sets `mock` for `--mode mock`.
- `VITE_E2E_RELAY_URL`: mock mode only. When set to a loopback `ws://`
  relay with `--mode mock`, every read and write goes to that relay alone.
- `VITE_APP_VERSION`, `VITE_SOURCE_URL`: optional, shown on the About page.

### Try it without real money

Use mock mode against the local relay. Nothing reaches a public relay;
price lookups (BTC/USD rate) still go to public price services.

1. Terminal 1: `bun run relay`
2. In `.env` add `VITE_E2E_RELAY_URL=ws://127.0.0.1:7777`.
   Terminal 2: `bun run dev:mock`. The header shows a MOCK badge.
3. Terminal 3: `bun run sample-product`, then open the printed page.
4. To sign in, use a throwaway key, never a real one:
   `bun -e 'import { generateSecretKey, nip19 } from "nostr-tools"; console.log(nip19.nsecEncode(generateSecretKey()))'`
   and paste it in Sign In.

Delete `.local-relay/` to start from an empty relay.

## Map

| Path                             | Holds                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `shop.config.ts`                 | The store settings (below). The file a store owner edits.                                                           |
| `src/env.ts`                     | Turns `.env` into core's configuration; passes `shop.config.ts`. First import of `src/main.tsx`.                    |
| `src/main.tsx`                   | Entry: providers, order delivery resume, cache pruning. Leave its logic alone.                                      |
| `src/routes/`                    | One file per page (TanStack Router file routes). `__root.tsx` is the layout: header, footer, titles.                |
| `src/routeTree.gen.ts`           | Generated. Never edit; `bun run routes` rewrites it.                                                                |
| `src/components/`                | Storefront components: header, product cards, cart bar, wallet and payment panels.                                  |
| `src/hooks/`                     | Storefront hooks, including the product feed hooks (`useProgressiveProducts.ts`).                                   |
| `src/lib/`                       | Storefront helpers and screen text rules.                                                                           |
| `src/data/market-merchants.json` | The curated seller list (hex public keys).                                                                          |
| `src/styles/index.css`           | App-level CSS (Tailwind entry).                                                                                     |
| `src/ui/`                        | The component kit: `components/`, `theme/`, `styles/`, `legal/`, `assets/`, `tailwind.preset.js`. Yours to restyle. |
| `public/`                        | Logo, icons, web manifest, placeholder images.                                                                      |
| `index.html`                     | Document title, description and social-card tags.                                                                   |
| `scripts/`                       | `generate-routes.ts`, `local-relay.ts`, `sample-product.ts`.                                                        |
| `vendor/conduit-core/`           | Built `@conduit/core`. Never edit.                                                                                  |

### Settings (`shop.config.ts`)

Core checks every value when the app starts and stops with a message naming
the setting if one is not allowed.

| Setting                          | Values                                      | Effect for a buyer                                                                                                                       |
| -------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `app.name`                       | non-empty text (default `"Conduit"`)        | Store name in page titles (`"<page> \| <name> Market"`), the source switch, notices. Not in `index.html`, the About page or legal pages. |
| `catalog.defaultSource`          | `"following"`, `"conduit"`, `"combined"`    | The product source the products page starts on: followed sellers, the curated list, or both. Shoppers can switch.                        |
| `catalog.curatedMerchantPubkeys` | hex public keys                             | The curated sellers; read from `src/data/market-merchants.json`.                                                                         |
| `checkout.flows`                 | one or both of `"pay_now"`, `"order_first"` | Which checkout flows are offered. Without `"pay_now"` a guest cannot check out and is asked to sign in.                                  |
| `checkout.guest.enabled`         | `true` / `false`                            | Whether a signed-out visitor may check out as a guest.                                                                                   |
| `checkout.guest.requirePhone`    | `true` / `false`                            | Whether a guest must give a phone number as well as an email.                                                                            |
| `tips.enabled`                   | `true` / `false`                            | Whether the "Leave a Tip" entry (a tip to the Conduit project) is shown.                                                                 |

### Branding: where it lives

| What                 | Where                                                                                                                                                                                                            |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Store name           | `shop.config.ts` `app.name`; the word "Market" after it in titles is in `MarketProductRoot` in `src/routes/__root.tsx`.                                                                                          |
| Header logo          | `public/images/logo/logo-full.svg`; the "market" word beside it is in `Logo()` in `src/components/MarketHeader.tsx`.                                                                                             |
| Icons                | `public/favicon.svg`, `public/pwa-192x192.png`, `public/pwa-512x512.png`, `public/apple-touch-icon.png`, `public/images/logo/logo-icon.svg`.                                                                     |
| Colours and themes   | `src/ui/styles/theme.css` (CSS variables per theme: `night-market`, `day-market`; brand colours at the top); theme names in `src/ui/theme/definitions.ts`; Tailwind colour names in `src/ui/tailwind.preset.js`. |
| Fonts                | `src/ui/styles/typography.css`, `src/ui/assets/fonts/`, preloads in `src/main.tsx`.                                                                                                                              |
| Document title, meta | `index.html` (title, description, Open Graph and Twitter tags, canonical URL); `public/manifest.webmanifest`. The canonical URL for seller pages is set in `MarketProductRoot` in `src/routes/__root.tsx`.       |
| Page titles          | `getPageTitle` in `src/routes/__root.tsx` (one line per route).                                                                                                                                                  |
| About page           | `src/routes/about.tsx` (text, protocol list) and `src/ui/components/AboutPagePanel.tsx` (layout, repository label).                                                                                              |
| Legal pages          | `src/routes/privacy-policy.tsx`, `src/routes/terms-of-service.tsx`; the text is Conduit's, in `src/ui/legal/versions/`. A store must publish its own terms: replace what these routes render.                    |
| Footer               | `LegalFooter` in `src/ui/components/LegalFooter.tsx`, filled in `RootShell` in `src/routes/__root.tsx`.                                                                                                          |

## Recipes

Each was checked to typecheck and build (`bun run check`). After any recipe,
run `bun run check`.

**Rename and rebrand the store.** Set `app.name` in `shop.config.ts`. Replace
"Conduit Market" and `https://shop.conduit.market/` in `index.html` and
`public/manifest.webmanifest`. In `src/routes/__root.tsx` change
`` `${title} | ${config.app.name} Market` `` if "Market" should go, and the
canonical URL in `MarketProductRoot`. Replace the files in
`public/images/logo/` and the icons, and the "market" word in `Logo()`. For
colours, change the brand variables at the top of `src/ui/styles/theme.css`
(for example `--brand-purple`, which drives `--primary-500`).

**Show only a curated list of sellers.** Put their 64-character lowercase hex
public keys in `src/data/market-merchants.json` (a JSON array) and set
`catalog.defaultSource: "conduit"`. A signed-in shopper can still switch
to "Following" on the products page (`MARKET_SOURCE_OPTIONS` in
`src/components/MarketBrowseNavigation.tsx`).

**Turn guest checkout off.** `checkout.guest.enabled: false`.

**Offer one checkout flow.** `checkout.flows: ["pay_now"]` or
`["order_first"]`. With only `"order_first"`, guests cannot order.

**Turn tips off.** `tips.enabled: false`.

**Add a page.** Create `src/routes/<name>.tsx`:

```tsx
import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/<name>")({ component: Page })

function Page() {
  return <h1 className="text-2xl font-semibold">Title</h1>
}
```

`bun run typecheck` regenerates the route tree. Add its title to
`getPageTitle` in `src/routes/__root.tsx` (otherwise the tab says "Not
Found"). To link it from the footer, put a second `<Link to="/<name>">` next
to the About link in the `aboutLink` prop in `RootShell` (wrap both in
`<>...</>`). Paths of one segment that are not a route are treated as a
seller profile (`src/routes/$identityRef.tsx`), so pick a name that is not a
public key.

**Change the product card or the home page layout.** `/` redirects to
`/products` (`src/routes/index.tsx`), so the home page is
`src/routes/products/index.tsx`. The grid's columns are
`PRODUCT_GRID_CLASS_NAME` in `src/components/ProductGridCard.tsx`. The card's
data and actions are in `ProductGridCard`; its look (title, image, price,
badges) is `ProductCard` in `src/ui/components/ProductCard.tsx`. Change
markup and classes freely; keep the props they pass on.

**Add a custom product feed.** Use `useProgressiveProducts` from
`src/hooks/useProgressiveProducts.ts`:

```tsx
import { useShopperPricing } from "@conduit/core"
import { PRODUCT_GRID_CLASS_NAME } from "../components/ProductGridCard"
import { ResolvedProductGridCard } from "../components/ResolvedProductGridCard"
import { useProgressiveProducts } from "../hooks/useProgressiveProducts"

const SELLERS = ["<64-char hex public key>"]

function Picks() {
  const pricing = useShopperPricing()
  const feed = useProgressiveProducts({
    scope: "marketplace",
    catalogSource: "conduit",
    seedAuthorPubkeys: SELLERS,
  })
  return (
    <ul className={PRODUCT_GRID_CLASS_NAME}>
      {feed.products.map((product) => (
        <li key={product.id} className="h-full">
          <ResolvedProductGridCard
            product={product}
            family={feed.familiesByProductId[product.id]}
            familyHydrating={feed.isHydrating}
            btcUsdRate={pricing.quote}
            pricePreference={pricing.preference}
          />
        </li>
      ))}
    </ul>
  )
}
```

What it can do: show the signed listings of the sellers you name, newest
first, at most `limit`; one seller's shop with
`{ scope: "storefront", merchantPubkey, textQuery, tag, sort }` (`sort`:
`"newest"`, `"price_asc"`, `"price_desc"`); one product with
`useProgressiveProductDetail(productId)`. It reads the configured relays,
verifies each listing's signature, applies deletions and keeps results in
the browser cache. The seller list can come from your own
service: fetch it (for example with `useQuery` from `@tanstack/react-query`)
and pass the keys as `seedAuthorPubkeys`. The service decides _who_; never
show product data from a service without the signed listing behind it.

What it cannot do: search, filter or sort a multi-seller feed on the relays
(for `scope: "marketplace"` it ignores `textQuery`, `tags` and `sort`), rank
by a score of your own, or page on the relays. Filter and sort the returned
`feed.products` yourself (for example by `product.price`, `product.tags` or
`product.createdAt`). Core's lower-level reads
(`getMarketplaceProducts`, `getMerchantStorefront`, `getProductDetail`) are
public but are what these hooks wrap; prefer the hooks.

## Rules

- **No direct relay, database or wallet access from the app.** Do not
  import `SimplePool`, `Relay` or `WebSocket` code, `dexie` or `indexedDB`,
  `@getalby/sdk` or `window.webln` in `src/`. Use core's hooks and functions
  (`useAuth`, `useConduitSession`, `useCart`, `useProfile`,
  `useShopperPricing`, `useProductCartFulfillment`, the feed hooks above, and
  the rest of what `@conduit/core` exports). If something you need is not
  there, say so; do not work around it.
- **Never mark an order paid, and never change payment, order or stock
  logic.** Payment status comes from proof or from the seller.
- **The checkout screen uses four core hooks.** `src/routes/checkout.tsx`
  takes its state and every send and pay step from `useCheckoutSession`,
  `useCheckoutOffer` and `useCheckoutActions`, and opens a checkout link
  with `useCheckoutIntentImport`. The payment lock and the money-path rules
  (what may be sent or paid, the stock, price and shipping checks before an
  order goes out, the session checks around each step, and the recovery of
  an interrupted checkout) live in core behind them. You may change the
  screen's text, markup and classes, and what it shows from the hooks'
  results.
  - Do not reorder the hook calls, or call one conditionally:
    `CheckoutPage` reads `Route.useSearch()` and `useNavigate()`, then calls
    `useCheckoutSession`, `useCheckoutOffer` and `useCheckoutActions`, each
    with the results of the ones before it. Their effects run in that order.
  - Pass the router's own `navigate`, not a wrapper: pay now waits for it
    before it releases the payment lock.
  - Send and pay only through `placeOrder` and `payNow`; do not rebuild
    either in the screen. The hold button's `canComplete` may read
    `paymentInFlightRef` (the payment lock); never write it.
  - Keep the ids of the delivery form's inputs (`ship-country`,
    `ship-first-name`, `ship-last-name`, `ship-street`, `ship-postal`,
    `ship-city`, `ship-state`, `ship-email`, `ship-phone`): the submit check
    focuses the first invalid one by id.
  - If a request needs any of this changed, stop and say so.
- **Keep the start-up work in `src/main.tsx`.** Do not change, reorder,
  remove or bypass `MarketAuthQueryBoundary` or the pruning calls. If a
  request needs either changed, stop and say so.
- **The orders screen uses three core hooks.** `src/routes/orders.tsx`
  takes its orders and every order action from `useBuyerOrders`,
  `useSelectedBuyerOrder` and `useBuyerOrderDetail`. The money-path rules
  (who may pay, retry, report or resend, and the session checks around
  each step) live in core behind them. You may change the screen's text,
  markup and classes, and what it shows from the hooks' results.
  - Do not reorder the hook calls, or call one conditionally: `OrdersPage`
    calls `useBuyerOrders`, then its filter and selection, then
    `useSelectedBuyerOrder`; `OrderDetail` calls `useBuyerOrderDetail`
    first.
  - Keep the `key` on `<OrderDetail>` (buyer, merchant and order). It gives
    each order its own busy state, errors, address dialog and reply draft.
  - Start payment and recovery steps only through the hook's `run`
    actions; do not rebuild them in the screen. If a request needs one
    changed, stop and say so.
- **Do not edit `vendor/` or `node_modules/`.** A new core comes as a new
  `vendor/conduit-core/` from the project that publishes it.
- **No test data on public relays.** Try orders and products in mock mode
  on the local relay only (`bun run relay`, `bun run dev:mock`,
  `bun run sample-product`). Deleting a Nostr event does not erase it.
- **No secrets in the repository.** Keys (`nsec...`), wallet connection
  strings (`nostr+walletconnect://...`) and `.env` stay out of git and out
  of code. Use throwaway keys for testing.
- **Do not edit `src/routeTree.gen.ts`.** It is generated.

## Verify a change

1. `bun run check` passes.
2. Manual run in mock mode (see "Try it without real money"): the products
   page loads with no error in the browser console; open the sample product,
   add it to the cart, open the cart and press "Order"; the checkout page
   shows the delivery form and the flows your settings allow (guest or sign
   in). With the sample seller, who has no Lightning address and no shipping
   options, sending the order needs a signed-in buyer (throwaway key). Going
   further (the seller accepting, invoicing and confirming payment) needs
   the seller app on the same local relay.
