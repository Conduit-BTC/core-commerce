# AGENTS.md: Nostr shop

Instructions for a coding assistant working in this project. Read all of it
before changing anything.

## What this is

A Nostr storefront: shoppers browse signed product listings from independent
sellers, keep a cart per seller, and send orders as encrypted Nostr messages;
payment is over Lightning (pay at checkout, or pay the seller's invoice after
ordering). It is a buyer app as a standalone project. Sellers use a separate
seller app, which is not part of this project: the seller template is its
counterpart (see "Pairing with a seller app" below).

- React 19, TanStack Router (file-based routes) and TanStack Query, Vite,
  Tailwind CSS 4, TypeScript. Package manager and script runner: `bun`.
- All commerce logic (catalog reads, cart, checkout, orders, payments,
  messages, relays, browser storage, sign-in) is in `@conduit-markets/core`,
  an npm package (in `node_modules/`). You use it; you never change it.

## Run, build, check

```sh
bun install
cp .env.example .env          # optional; the relays are in shop.config.ts
bun run dev                   # http://localhost:3000, real relays, real money
bun run check                 # route tree, typecheck, production build
```

The dev servers (`dev`, `dev:mock`) answer on this machine only. To open one
to other devices on your network (a phone, say), add `--host`:
`bun run dev --host`.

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

- The relays are `network` in `shop.config.ts`. The default relay,
  `network.defaultRelay`, is one `wss://` URL; every relay role (reading,
  publishing, private inboxes, zap receipts, remote-signer pairing) uses it
  unless `network` lists more (`appRelays`, `zapRelays`, `pairingRelays`; see
  `ConduitNetworkConfigInput` in `@conduit-markets/core/config`). A shopper who has
  no private inbox gets one on the default relay, so the seller's order
  updates and messages reach them there; it must accept NIP-17 private
  messages. An inbox a shopper declared before is never changed.
  `vite.config.ts` refuses to start or build without a `wss://` default
  relay.
- `VITE_DEFAULT_RELAY_URL` (optional): one `wss://` relay URL that replaces
  `network.defaultRelay`.
- `VITE_SECOND_INBOX_RELAY_URL` (optional): one more `wss://` relay URL
  that new private inboxes list beside the default relay.
- Orders go to the seller's own inbox relays. The configured relays carry
  product listings, profiles, the inbox lists themselves (so each side can
  find the other's inbox) and messages for inboxes on those relays.
- `VITE_BLOSSOM_SERVER_URL` (optional): replaces `media.fallbackServer` in
  `shop.config.ts`, the media server an upload uses when the uploader has
  chosen none.
- `VITE_LIGHTNING_NETWORK`: `mainnet` (default), `signet`, `testnet` or
  `mock`. `.env.mock` sets `mock` for `--mode mock`. Any other value stops
  the app at start-up with an error naming the setting.
- `VITE_E2E_RELAY_URL`: mock mode only. When set to a loopback `ws://`
  relay with `--mode mock`, every read and write goes to that relay alone.
- `VITE_APP_VERSION`, `VITE_SOURCE_URL`: optional, shown on the About page.
  With `VITE_SOURCE_URL` (your repository) the About page links to it and
  the footer gets a "Report a Bug" link to its issue tracker
  (`app.bugReportUrl` in `shop.config.ts` names another page); without
  either neither is shown.

### Try it without real money

Use mock mode against the local relay. Nothing reaches a public relay;
price lookups (BTC/USD rate) still go to public price services.

1. Terminal 1: `bun run relay`
2. Put `VITE_E2E_RELAY_URL=ws://127.0.0.1:7777` in `.env.mock.local` (not
   `.env`: Vite reads `.env.mock.local` only in mock mode, and outside mock
   mode the app stops at start-up when the setting is present).
   Terminal 2: `bun run dev:mock`. The header shows a MOCK badge.
3. Terminal 3: `bun run sample-product`, then open the printed page.
4. To sign in, use a throwaway key, never a real one:
   `bun -e 'import { generateSecretKey, nip19 } from "nostr-tools"; console.log(nip19.nsecEncode(generateSecretKey()))'`
   and paste it in Sign In.

Payments in mock mode cannot finish. Pay now asks the seller's Lightning
address (a real one, over the internet) for an invoice, and mock mode refuses
the mainnet invoice it returns after the order has been sent; an invoice the
seller sends after an order is a fake one the shop can neither pay nor
report. A mock order becomes paid only when the seller confirms it by hand.

Real payments with every order still on the local relay: start the shop as
in step 2 with `VITE_LIGHTNING_NETWORK=mainnet bun run dev:mock` (and the
seller app the same way). Mock mode keeps the relay isolation; the variable
turns real Lightning on, and the MOCK badge goes away, so nothing on screen
says the money is real. Use small amounts and wallets made for testing.

How a payment is confirmed, on a local relay or not:

- Pay now ("Hold to zap out") asks the seller's Lightning address for a
  private invoice. It is a public zap only when the buyer chooses "Public
  zap as shopper".
- Paid with a wallet connected in the shop: the shop checks the wallet's
  payment secret against the invoice and sends the seller a payment proof
  at once. The seller confirms by hand (Confirm payment).
- Paid from an outside wallet (QR or copied invoice): the buyer presses
  "Report payment to merchant" on the order, then the seller confirms.
- A public zap's receipt (kind 9735) is published by the seller's Lightning
  address provider to the relays named in the zap request. A provider cannot
  reach a local relay, so there the shop relies on the proof or the report
  above; on public relays the receipt arrives normally.
- An invoice the seller sends after an order is confirmed automatically only
  when the seller created it with their receiving wallet in the seller app
  and that app is open; otherwise the seller confirms by hand.

Delete `.local-relay/` to start from an empty relay.

## Pairing with a seller app

This shop and a seller app (made from the seller template) are two projects
that work as one store. They meet on Nostr: the shop sends each order to
the seller's private inbox, and the seller app reads it there. For the two
to pair:

- Same `app` block in both settings files: `app.name`, `app.clientTag`,
  `app.shopUrl`, `app.sellerAppUrl` (and `app.previewHostPairs` if you use
  them). This shop's `sellerAppUrl` is the seller app's address; the seller
  app's `shopUrl` is this shop's address.
- Same default relay in both projects (`network.defaultRelay`, or
  `VITE_DEFAULT_RELAY_URL` in both `.env` files).
- Beside each order the shop sends the seller a notice: "A new order was
  sent to you through `<name>` Market." with a link to
  `<sellerAppUrl>/orders?order=<id>`. The seller app recognises the notice
  (and keeps it out of its Messages) only when the name, client tag and
  addresses match its own settings.
- Locally the two pair by port without any address set: this shop on 3000
  (`bun run dev`) and the seller app on 3001.
- `app.sellerAppUrl` is empty (`null`) in this template until the seller
  app has its address. Without it the notice has no link, and the seller
  app shows it as an ordinary message. Orders still work: the order itself
  reaches the seller's inbox either way.

## Map

| Path                             | Holds                                                                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `shop.config.ts`                 | The store settings (below). The file a store owner edits.                                                     |
| `src/env.ts`                     | Turns `.env` into core's configuration; passes `shop.config.ts`. First import of `src/main.tsx`.              |
| `src/main.tsx`                   | Entry: providers, order delivery resume, cache pruning. Leave its logic alone.                                |
| `src/routes/`                    | One file per page (TanStack Router file routes). `__root.tsx` is the layout: header, footer, titles.          |
| `src/routeTree.gen.ts`           | Generated. Never edit; `bun run routes` rewrites it.                                                          |
| `src/components/`                | Storefront components: header, product cards, cart bar, wallet and payment panels.                            |
| `src/hooks/`                     | Storefront hooks, including the product feed hooks (`useProgressiveProducts.ts`).                             |
| `src/lib/`                       | Storefront helpers and screen text rules.                                                                     |
| `src/data/market-merchants.json` | The curated seller list (hex or npub keys). Empty (`[]`) in the template; see "Fill the curated seller list". |
| `src/styles/index.css`           | App-level CSS (Tailwind entry).                                                                               |
| `src/ui/`                        | The component kit: `components/`, `theme/`, `styles/`, `assets/`, `tailwind.preset.js`. Yours to restyle.     |
| `public/`                        | Logo, icons, web manifest, placeholder images.                                                                |
| `index.html`                     | The page shell. Title, description and social-card tags are added by `shopHead()` in `vite.config.ts`.        |
| `scripts/`                       | `generate-routes.ts`, `local-relay.ts`, `sample-product.ts`.                                                  |

### Settings (`shop.config.ts`)

Core checks every value when the app starts and stops with a message naming
the setting if one is not allowed.

| Setting                              | Values                                                                                                                | Effect for a buyer                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.name`                           | non-empty text (default `"My Shop"`)                                                                                  | Store name in the page title and social cards (`index.html`), page titles (`"<page> \| <name> Market"`), the source switch, the About page, the legal placeholders, notices, and the core messages that name the store.                                                                                                                                                                               |
| `app.shopUrl`                        | an http(s) origin, or `null` (default)                                                                                | The shop's public address once deployed. Canonical and social-card URLs, product and store share links, the public zap note and the shop's NIP-89 handler use it; `null` leaves them out.                                                                                                                                                                                                             |
| `app.sellerAppUrl`                   | an http(s) origin, or `null` (default)                                                                                | The seller app your sellers use. The order notification a seller receives links to its order page there; `null`: no link.                                                                                                                                                                                                                                                                             |
| `app.clientTag`                      | letters, digits, `.`, `_`, `-`                                                                                        | The value put in the Nostr `client` tag of events the shop writes, and the d-tag of its NIP-89 handler. Default: `app.name` in lowercase with `-` between words (`"my-shop"`).                                                                                                                                                                                                                        |
| `app.previewHostPairs`               | `[shop host, seller app host]` pairs                                                                                  | Preview deployments of the shop and its seller app; links between the two stay within a pair. Default none; leave it out unless you deploy both.                                                                                                                                                                                                                                                      |
| `app.stagingHosts`                   | host names                                                                                                            | Staging deployments, for a deployment check of the validated-order compatibility lane. Default none; leave it out.                                                                                                                                                                                                                                                                                    |
| `catalog.defaultSource`              | `"following"`, `"curated"`, `"combined"`                                                                              | The product source a signed-in shopper starts on: followed sellers, the curated list, or both (`"combined"` here). Signed-in shoppers can switch. A visitor who is not signed in always sees the curated list.                                                                                                                                                                                        |
| `catalog.curatedMerchantPubkeys`     | hex or `npub1...` public keys                                                                                         | The curated sellers; read from `src/data/market-merchants.json`, empty here. While it is empty, the products page says "No product listings found yet." and where to add sellers.                                                                                                                                                                                                                     |
| `checkout.flows`                     | one or both of `"pay_now"`, `"order_first"`                                                                           | Which checkout flows are offered. Without `"pay_now"` a guest cannot check out and is asked to sign in.                                                                                                                                                                                                                                                                                               |
| `checkout.guest.enabled`             | `true` / `false`                                                                                                      | Whether a signed-out visitor may check out as a guest.                                                                                                                                                                                                                                                                                                                                                |
| `checkout.guest.requirePhone`        | `true` / `false`                                                                                                      | Whether a guest must give a phone number as well as an email.                                                                                                                                                                                                                                                                                                                                         |
| `checkout.limits.maxLines`           | a whole number from 1 to 20 (default `20`)                                                                            | Most products in one checkout link (a link from another site that fills the cart and opens checkout); a longer link is refused. The cart itself is not limited.                                                                                                                                                                                                                                       |
| `checkout.limits.maxQuantityPerLine` | a whole number from 1 to 99 (default `99`)                                                                            | Most units of one product in a checkout link; a link asking for more is refused.                                                                                                                                                                                                                                                                                                                      |
| `pricing.rateMaxAgeMs`               | milliseconds, 30000 to 3600000 (default `300000`, 5 minutes)                                                          | How old an exchange rate may be before prices converted with it are stale: paying now with a fiat-priced item needs a rate this fresh, and prices shown with an older one say so. The rate is fetched again at 80% of this age. Use the same value as the seller app.                                                                                                                                 |
| `inventory.lowStockBuffer`           | a whole number from 0 (default `0`, off)                                                                              | When a purchase would leave a listing with fewer units than this (stock after the purchase below the buffer), checkout does not take payment for that seller's order and sends it first ("Send order"), saying "Few left: the seller confirms this order first.". Listings without a stock count never trigger it. Only with `"order_first"` in `checkout.flows`; otherwise paying at checkout stays. |
| `shipping.blockedCountries`          | uppercase ISO country codes; must keep the locked `AF BY CU ER HT IR KP RU SD SS SY TM UA YE` (default: those)        | Countries no destination list offers and checkout refuses. The locked fourteen are fixed in core (no store ships there) and core stops at start-up if one is missing; add codes to block more.                                                                                                                                                                                                        |
| `shipping.strictAddressCountries`    | some of `"US"`, `"CA"`, `"GB"`, `"AU"`, `"NZ"` (default: all five)                                                    | Countries whose delivery addresses are checked strictly: the postal code must match the country's format and is checked against the state and city. Any other country only gets "Review it carefully before paying".                                                                                                                                                                                  |
| `browse.pageSizes.products`          | a whole number from 1 to 100 (default `12`)                                                                           | How many products the products page shows at first, and how many more "Show more" adds.                                                                                                                                                                                                                                                                                                               |
| `browse.pageSizes.sellers`           | a whole number from 1 to 100 (default `12`)                                                                           | The same for sellers (Merchants page, store menu).                                                                                                                                                                                                                                                                                                                                                    |
| `search.minRemoteQueryLength`        | a whole number from 2 to 10 (default `2`)                                                                             | The shortest search query sent to relays; a shorter one searches this device only.                                                                                                                                                                                                                                                                                                                    |
| `search.accountCandidateLimit`       | from `search.profileResults` to 24 (default `20`)                                                                     | How many accounts one account search asks for. More than are shown, because the Merchants page first removes sellers it already lists.                                                                                                                                                                                                                                                                |
| `search.profileResults`              | from 1 to `search.accountCandidateLimit` (default `5`)                                                                | How many account suggestions the header search and the Merchants page show.                                                                                                                                                                                                                                                                                                                           |
| `profile.maxLengths`                 | `{ name, displayName, about, nip05, lud16 }`, each from 1 to its ceiling (default and ceiling 50, 100, 500, 100, 100) | The longest value each field of the Profile page accepts, in characters. Core does not allow more.                                                                                                                                                                                                                                                                                                    |
| `messages.maxAttachmentBytes`        | bytes, 1024 to 8388608 (default `8388608`, 8 MiB)                                                                     | The largest file a private message may attach; a bigger one is refused. Files from others are read up to 8 MiB whatever this says.                                                                                                                                                                                                                                                                    |
| `tips.enabled`                       | `true` / `false` (`false` here)                                                                                       | Whether the "Leave a Tip" entry is shown (footer, and on a paid order). `true` needs `tips.lightningAddress` and `tips.recipientPubkey`; without them core stops at start-up naming the missing setting.                                                                                                                                                                                              |
| `tips.lightningAddress`              | `"name@domain"`, or `null` (default)                                                                                  | The Lightning address tips are paid to (its pay request is `https://<domain>/.well-known/lnurlp/<name>`).                                                                                                                                                                                                                                                                                             |
| `tips.recipientPubkey`               | 64-character lowercase hex, or `null`                                                                                 | The Nostr public key of the tip recipient. A signed-in shopper's tip is a public zap naming this key; the thank-you waits for a zap receipt that names it.                                                                                                                                                                                                                                            |
| `tips.message`                       | non-empty text                                                                                                        | The public note a signed-in shopper's tip posts, shown before they tip. Set, it is also the tip dialog's line. Default `"Supporting <app.name>."`.                                                                                                                                                                                                                                                    |
| `tips.minSats`                       | a whole number from 1 to 100000000 (default `100`)                                                                    | The smallest tip, in sats; the tip dialog refuses less ("Enter a whole number of at least 100 sats.").                                                                                                                                                                                                                                                                                                |
| `tips.presetsSats`                   | 1 to 6 different whole numbers, each at least `tips.minSats` (default `[111, 1111, 11111]`)                           | The amounts offered as buttons in the tip dialog, in that order; the first is preselected.                                                                                                                                                                                                                                                                                                            |

`listing` exists in core but is the seller app's; this shop does not read
it.

### Branding: where it lives

| What                 | Where                                                                                                                                                                                                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Store name           | `shop.config.ts` `app.name`; the word "Market" after it in titles is in `MarketProductRoot` in `src/routes/__root.tsx`. Core names the app `"<name> Market"` in its NIP-89 handler and order notifications.                                                                               |
| Header logo          | `public/images/logo/logo-full.svg`; the "market" word beside it is in `Logo()` in `src/components/MarketHeader.tsx`.                                                                                                                                                                      |
| Icons                | `public/favicon.svg`, `public/pwa-192x192.png`, `public/pwa-512x512.png`, `public/apple-touch-icon.png`, `public/images/logo/logo-icon.svg`.                                                                                                                                              |
| Colours and themes   | `src/ui/styles/theme.css` (CSS variables per theme: `night-market`, `day-market`; brand colours at the top); theme names and storage key in `shop.config.ts` `brand.theme`; Tailwind colour names in `src/ui/tailwind.preset.js`.                                                         |
| Kit brand            | `shop.config.ts` `brand`, passed to the kit by `<BrandProvider>` in `src/main.tsx`: the onboarding link on the sign-in screen, wallet links beside "Open Lightning wallet" (`"cash-app"`), theme names and storage key, links about the public media server. Neutral here (none of them). |
| Fonts                | `src/ui/styles/typography.css`, `src/ui/assets/fonts/`, preloads in `src/main.tsx`.                                                                                                                                                                                                       |
| Document title, meta | `shopHead()` in `vite.config.ts` writes the title, description, Open Graph and Twitter tags from `app.name`, and the canonical URL from `app.shopUrl`; `public/manifest.webmanifest` has its own name.                                                                                    |
| Page titles          | `getPageTitle` in `src/routes/__root.tsx` (one line per route).                                                                                                                                                                                                                           |
| About page           | `src/routes/about.tsx` (text, protocol list) and `src/ui/components/AboutPagePanel.tsx` (layout); the repository comes from `VITE_SOURCE_URL`.                                                                                                                                            |
| Legal pages          | `src/routes/privacy-policy.tsx`, `src/routes/terms-of-service.tsx`: placeholders saying the store has not published its policy or terms yet. Replace them with the store's own before taking orders.                                                                                      |
| Footer               | `LegalFooter` in `src/ui/components/LegalFooter.tsx`, filled in `RootShell` in `src/routes/__root.tsx`.                                                                                                                                                                                   |

### Protocol names are not branding

Some names in core look like the brand but are the shared data format every
shop and seller app read and write: tag names and d-tags such as
`conduit_shipping_table`, `conduit-shipping-policy`, the `conduit` order
extension tag and the `conduit-order-notification` message subject. Core
fixes them; they are not settings. Do not rename or configure them: a
renamed one breaks orders and shipping with every other app and with the
data already on relays.

## Sign-in

One account is signed in at a time. Core keeps that one session in the
browser and nothing else: no list of accounts, no account switcher. Two
hooks from `@conduit-markets/core` carry mkstack's names and shapes; both are a thin
layer over `useAuth` and hold no state of their own.

- `useCurrentUser()` returns `{ user, metadata }`. `user` is
  `{ pubkey, signer }` while signed in and `undefined` otherwise; `signer`
  is the session's own signer (`signEvent`, `encryptNip44`, ...).
  `metadata` is the account's profile from `useProfile` (`name`,
  `displayName`, `picture`, ...), `undefined` when signed out.
- `useLoginActions()` returns four actions, each a promise: `extension()`
  (NIP-07 browser extension), `bunker(uri)` (NIP-46 `bunker://` URI),
  `nsec(input)` (local key) and `logout()`. Unlike mkstack, `nsec` takes the
  `<input>` element that holds the key, not the key text: core reads and
  clears it, so the key never sits in a variable or in React state. To sign
  in as another account, `logout()` first.

```tsx
import { useCurrentUser, useLoginActions } from "@conduit-markets/core"

function AccountButton() {
  const { user, metadata } = useCurrentUser()
  const { extension, logout } = useLoginActions()
  if (!user)
    return (
      <button onClick={() => void extension().catch(() => undefined)}>
        Sign in
      </button>
    )
  return (
    <button onClick={() => void logout().catch(() => undefined)}>
      Sign out {metadata?.displayName ?? metadata?.name ?? ""}
    </button>
  )
}
```

`useAuth` stays for everything else: `status`, `error` (a failed action
sets it) and `signerReadiness`; the Nostr Connect QR flow
(`connect({ method: "nip46", nip46Flow: "nostrconnect" })`,
`nostrConnectUri`); the signer's approval link (`authUrl`); restoring a
session (`connect({ mode: "restore" })`); pasting a key from the clipboard
(`pasteLocalKey`). The sign-in screen (`src/components/SignerSwitch.tsx`)
uses `useAuth` directly.

Sign-in secrets (an nsec, a `bunker://` URI) are never logged, shown,
put in React state, a URL or an error report, or written anywhere
(`localStorage`, files, the repository). Hand them straight to the action;
do not store a list of accounts or keys yourself.

## Recipes

Each was checked to typecheck and build (`bun run check`). After any recipe,
run `bun run check`.

**Rename and rebrand the store.** Set `app.name` in `shop.config.ts`, and
`app.shopUrl` once the shop has its address; the page title and social-card
tags follow. Change `name` and `short_name` in `public/manifest.webmanifest`
and, if you like, `SHOP_DESCRIPTION` in `vite.config.ts`. In
`src/routes/__root.tsx` change `` `${title} | ${config.app.name} Market` ``
if "Market" should go. Replace the placeholder files in `public/images/logo/`
and the icons, and the "market" word in `Logo()`. For colours, change the
brand variables at the top of `src/ui/styles/theme.css` (for example
`--brand-purple`, which drives `--primary-500`).

**Publish your terms and privacy policy.** Replace the placeholder pages in
`src/routes/terms-of-service.tsx` and `src/routes/privacy-policy.tsx`. They
render without the header and footer; keep links out of them as plain
`<a href>`.

**Fill the curated seller list.** The list is empty in this template, so a
visitor who is not signed in sees "No product listings found yet." on the
products page (with a line saying to add sellers to this file), and a
signed-in shopper sees the sellers they follow. Put the sellers' public keys
in `src/data/market-merchants.json` as a JSON array, each a 64-character
lowercase hex key or an `npub1...` key, for example
`["<64-char hex public key>", "npub1..."]`. Core reads an `npub` key as hex
and stops at start-up naming any entry that is neither. Visitors then see
those sellers' listings, and the default `"combined"` source shows them
beside the sellers a shopper follows.

**Show only a curated list of sellers.** Fill the list (above) and set
`catalog.defaultSource: "curated"`. A signed-in shopper can still switch
to "Following" on the products page (`MARKET_SOURCE_OPTIONS` in
`src/components/MarketBrowseNavigation.tsx`).

**Turn guest checkout off.** `checkout.guest.enabled: false`. Tips (when
on) stay open to visitors who are not signed in.

**Offer one checkout flow.** `checkout.flows: ["pay_now"]` or
`["order_first"]`. With only `"order_first"`, guests cannot order.

**Turn tips on.** In `shop.config.ts` set `tips.enabled: true`,
`tips.lightningAddress` to the Lightning address that receives them and
`tips.recipientPubkey` to the recipient's Nostr public key (hex), and
optionally `tips.message`. Tips go only there; core has no tip address of
its own. Visitors who are not signed in can tip too, even with guest
checkout off. Use the same values in the seller app's `sell.config.ts` if it
should offer tips too.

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
import { useShopperPricing } from "@conduit-markets/core"
import { PRODUCT_GRID_CLASS_NAME } from "../components/ProductGridCard"
import { ResolvedProductGridCard } from "../components/ResolvedProductGridCard"
import { useProgressiveProducts } from "../hooks/useProgressiveProducts"

const SELLERS = ["<64-char hex public key>"]

function Picks() {
  const pricing = useShopperPricing()
  const feed = useProgressiveProducts({
    scope: "marketplace",
    catalogSource: "curated",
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
  the rest of what `@conduit-markets/core` exports). If something you need is not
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
  - The delivery form's inputs take their ids from `SHIPPING_FIELD_IDS` in
    `src/lib/checkout-validation.ts`, and the screen passes that map to
    `useCheckoutActions`: the submit check focuses the first invalid field
    by its id. To rename an input's id, change it there, not on the input.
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
- **Do not edit `node_modules/`.** A new core is a new version of
  `@conduit-markets/core` in `package.json`.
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
