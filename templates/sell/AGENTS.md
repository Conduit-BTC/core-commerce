# AGENTS.md: Nostr seller app

Instructions for a coding assistant working in this project. Read all of it
before changing anything.

## What this is

A Nostr seller app: a store owner publishes signed product listings, keeps
stock, receives orders as encrypted Nostr messages, invoices over Lightning,
confirms payment, ships, completes or cancels orders, and talks to buyers.
It is the seller side as a standalone project. Buyers order in a shop (a
separate storefront project, made from the shop template); see "Pairing with
a shop".

- React 19, TanStack Router (file-based routes) and TanStack Query, Vite,
  Tailwind CSS 4, TypeScript. Package manager and script runner: `bun`.
- All commerce logic (listings and stock, order state, invoices, payment
  checks, messages, relays, browser storage, sign-in) is in
  `@conduit-markets/core`, an npm package (in `node_modules/`). You use it;
  you never change it.

## Run, build, check

```sh
bun install
cp .env.example .env          # optional; the relays are in sell.config.ts
bun run dev                   # http://localhost:3001, real relays, real money
bun run check                 # route tree, typecheck, production build
```

The dev servers (`dev`, `dev:mock`) answer on this machine only. To open one
to other devices on your network (a phone, say), add `--host`:
`bun run dev --host`.

| Command             | What it does                                                     |
| ------------------- | ---------------------------------------------------------------- |
| `bun run dev`       | Dev server on port 3001 (a shop's dev server uses 3000).         |
| `bun run dev:mock`  | Dev server in mock mode (no money moves; see below).             |
| `bun run relay`     | A local relay on `ws://127.0.0.1:7777`, data in `.local-relay/`. |
| `bun run routes`    | Regenerates `src/routeTree.gen.ts` from `src/routes/`.           |
| `bun run typecheck` | `routes`, then `tsc --noEmit`.                                   |
| `bun run build`     | `typecheck`, then `vite build` into `dist/` (a static site).     |
| `bun run check`     | Same as `build`. Run it after every change; it must pass.        |
| `bun run preview`   | Serves `dist/`.                                                  |

### Environment (`.env`, never committed)

- The relays are `network` in `sell.config.ts`; use the same default relay
  as your shop. The default relay, `network.defaultRelay`, is one `wss://`
  URL; every relay role (reading, publishing, private inboxes, zap receipts,
  remote-signer pairing) uses it unless `network` lists more (`appRelays`,
  `zapRelays`, `pairingRelays`; see `ConduitNetworkConfigInput` in
  `@conduit-markets/core/config`). A seller who has no private inbox gets one on the
  default relay, so buyers' orders and messages reach them there; it must
  accept NIP-17 private messages. An inbox a seller declared before is never
  changed. `vite.config.ts` refuses to start or build without a `wss://`
  default relay.
- `VITE_DEFAULT_RELAY_URL` (optional): one `wss://` relay URL that replaces
  `network.defaultRelay`.
- `VITE_BLOSSOM_SERVER_URL` (optional): replaces `media.fallbackServer` in
  `sell.config.ts`, the media server an image upload uses when the seller
  has chosen none.
- `VITE_SECOND_INBOX_RELAY_URL` (optional): one more `wss://` relay URL
  that new private inboxes list beside the default relay.
- `VITE_LIGHTNING_NETWORK`: `mainnet` (default), `signet`, `testnet` or
  `mock`. `.env.mock` sets `mock` for `--mode mock`. Any other value stops
  the app at start-up with an error naming the setting.
- `VITE_E2E_RELAY_URL`: mock mode only. When set to a loopback `ws://`
  relay with `--mode mock`, every read and write goes to that relay alone.
- `VITE_NIP89_MERCHANT_D_TAG` (optional): overrides
  `sellerApp.nip89HandlerDTag` in `sell.config.ts`.
- `VITE_APP_VERSION`, `VITE_SOURCE_URL`: optional, shown on the About page.
  With `VITE_SOURCE_URL` (your repository) the About page links to it and
  the menu gets a "Report a Bug" link to its issue tracker
  (`app.bugReportUrl` in `sell.config.ts` names another page); without
  either neither is shown.

### Try it without real money

Use mock mode against the local relay. Nothing reaches a public relay;
price lookups (BTC/USD rate) still go to public price services.

1. Terminal 1: `bun run relay`
2. Put `VITE_E2E_RELAY_URL=ws://127.0.0.1:7777` in `.env.mock.local` (not
   `.env`: Vite reads `.env.mock.local` only in mock mode, and outside mock
   mode the app stops at start-up when the setting is present).
   Terminal 2: `bun run dev:mock`. The menu shows a `mock` badge.
3. Sign in with a throwaway key, never a real one:
   `bun -e 'import { generateSecretKey, nip19 } from "nostr-tools"; console.log(nip19.nsecEncode(generateSecretKey()))'`
4. Create a product on Products. Publishing sets up a private inbox on the
   local relay first if the account has none.
5. To receive an order, run a shop (shop template) in mock mode on the same
   local relay with the same `sell.config.ts` / `shop.config.ts` `app`
   values, sign in there with a second throwaway key, and order the product.

Invoices in mock mode: a wallet, the Lightning address, a browser wallet or
NWC is not asked; a fake invoice the shop cannot pay is sent instead. An
invoice pasted by hand is sent as pasted, after the same checks as outside
mock mode (a valid invoice for the order total, not expired, on the app's
network), so in mock mode it must be a regtest invoice (`lnbcrt…`); a
mainnet, testnet or signet invoice is refused. Paste only an invoice you are
ready to have paid.

Real payments with every order still on the local relay: start the app as
in step 2 with `VITE_LIGHTNING_NETWORK=mainnet bun run dev:mock` (and the
shop the same way). Mock mode keeps the relay isolation; the variable turns
real Lightning on, and the `mock` badge goes away, so nothing on screen says
the money is real. Use small amounts and wallets made for testing.

How a paid order is confirmed, on a local relay or not:

- **Automatically** only for an invoice you created on Orders with "My
  receiving wallet", in this browser: while the app is open, it looks the
  invoice up in that wallet and confirms the payment when it is settled.
- **By hand** for everything else: an invoice from your Lightning address, a
  browser wallet, the older wallet connection or a pasted invoice, and every
  pay-now order (the buyer paid your Lightning address at checkout). When
  the buyer paid with a wallet connected in the shop, the shop sends you a
  payment proof at once: check that your wallet received the amount, then
  press Confirm payment. When they paid from an outside wallet, the buyer
  presses "Report payment to merchant" in the shop, and Confirm payment
  appears for you once that report arrives. An order you have accepted also
  offers Confirm payment received, before any invoice, for a payment you
  checked in your wallet yourself.
- A shop's pay-now is a private invoice from your Lightning address unless
  the buyer chooses a public zap. A public zap's receipt (kind 9735) is
  published by your Lightning address provider to the relays named in the
  zap request, which cannot be a local relay. This app never reads
  receipts; the shop does.

Delete `.local-relay/` to start from an empty relay.

## Pairing with a shop

The seller app and a shop are two projects that work as one store. They
meet on Nostr: the shop sends orders to the seller's private inbox, and the
seller app reads them there. For a shop and this app to pair:

- Same `app` block in both settings files: `app.name`, `app.clientTag`,
  `app.shopUrl`, `app.sellerAppUrl` (and `app.previewHostPairs` if you use
  them). The shop's `sellerAppUrl` is this app's address; this app's
  `shopUrl` is the shop's address.
- Same default relay in both projects (`network.defaultRelay`, or
  `VITE_DEFAULT_RELAY_URL` in both `.env` files).
- The shop sends the seller, beside each order, a notice: "A new order was
  sent to you through `<name>` Market." with a link to
  `<sellerAppUrl>/orders?order=<id>`. This app recognises the notice (and
  keeps it out of Messages) only when the name, client tag and addresses
  match its own settings; otherwise it shows as an ordinary message. The
  order itself arrives either way.
- `app.sellerAppUrl` is empty (`null`) in both templates until this app has
  its address. Until then the shop's notice has no link and this app shows
  it as an ordinary message; orders still work.
- Product share links and buyer profile links in this app point at
  `app.shopUrl`. Without it the Products page shows no Share buttons, only a
  hint naming the setting. Locally the paired ports give working links
  without it: the shop on 3000 (its `bun run dev`) and this app on 3001. In
  mock mode `app.shopUrl` is never used: links go only to a shop on the
  paired port.

## Map

| Path                   | Holds                                                                                                      |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `sell.config.ts`       | The store settings (below). The file a store owner edits.                                                  |
| `src/env.ts`           | Turns `.env` into core's configuration; passes `sell.config.ts`. First import of `src/main.tsx`.           |
| `src/main.tsx`         | Entry: providers, the listing and deletion delivery workers, storage cleanup. Leave its logic alone.       |
| `src/routes/`          | One file per page (TanStack Router file routes). `__root.tsx` is the layout: sign-in gate, header, titles. |
| `src/routeTree.gen.ts` | Generated. Never edit; `bun run routes` rewrites it.                                                       |
| `src/components/`      | Seller components: header and menu, order cards, stock panel, product and shipping editors.                |
| `src/lib/`             | Screen helpers: order phases and search, product form rules, the sign-in guard (`auth.ts`).                |
| `src/styles/index.css` | App-level CSS (Tailwind entry).                                                                            |
| `src/ui/`              | The component kit: `components/`, `theme/`, `styles/`, `assets/`, `tailwind.preset.js`. Yours to restyle.  |
| `public/`              | Logo, icons, web manifest, `places/` (the place lists for listing areas and shipping zones).               |
| `index.html`           | The page shell. Title, description and social-card tags are added by `sellerHead()` in `vite.config.ts`.   |
| `scripts/`             | `generate-routes.ts`, `local-relay.ts`.                                                                    |

### Pages

| Route       | File                                                       | What the seller does there                                                                         |
| ----------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `/`         | `routes/index.tsx`                                         | Dashboard: setup readiness, recent orders and conversations, listing summary, charts.              |
| `/products` | `routes/products.tsx`                                      | Create, edit, publish and delete listings: price, images, tags, variations, stock, shipping, area. |
| `/orders`   | `routes/orders.tsx`                                        | The order queue and one order: accept, invoice, confirm payment, ship, complete, cancel, reopen.   |
| `/messages` | `routes/messages.tsx`                                      | Private conversations with buyers.                                                                 |
| `/shipping` | `routes/shipping.tsx`                                      | Shipping settings and the published shipping policy.                                               |
| `/wallet`   | `routes/wallet.tsx`                                        | Wallets: connect a receiving wallet, Lightning address, automatic payment checks.                  |
| `/network`  | `routes/network.tsx`                                       | The account's relay lists and private inbox.                                                       |
| `/profile`  | `routes/profile.tsx`                                       | The seller's public Nostr profile, including the Lightning address buyers pay.                     |
| `/about`    | `routes/about.tsx`                                         | About page (public; no sign-in).                                                                   |
| `/payments` | `routes/payments.tsx`                                      | Redirects to `/wallet`.                                                                            |
| legal pages | `routes/privacy-policy.tsx`, `routes/terms-of-service.tsx` | Placeholders (public; rendered without the header).                                                |

### Settings (`sell.config.ts`)

Core checks every value when the app starts and stops with a message naming
the setting if one is not allowed.

| Setting                                 | Values                                                                                                                | Effect                                                                                                                                                                                                                                                                                                |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.name`                              | non-empty text (default `"My Shop"`)                                                                                  | Store name in the page title and social cards (`"<name> Merchant"`), page titles (`"<page> \| <name> Merchant"`), sign-in screen, notices, About page, legal placeholders. Same as the shop's.                                                                                                        |
| `app.shopUrl`                           | an http(s) origin, or `null` (default)                                                                                | Your storefront's address. Product share links and buyer profile links point there. `null`: Products shows no Share buttons, only a hint naming this setting. Locally, see "Pairing with a shop".                                                                                                     |
| `app.sellerAppUrl`                      | an http(s) origin, or `null` (default)                                                                                | This app's own address. Canonical and social-card URLs. The shop's order notices link here (set the shop's `sellerAppUrl` to the same value).                                                                                                                                                         |
| `app.clientTag`                         | letters, digits, `.`, `_`, `-`                                                                                        | The Nostr `client` tag of events this app writes; the default NIP-89 d-tag is this followed by `-merchant`. Default: `app.name` in lowercase with `-` between words. Same as the shop's.                                                                                                              |
| `app.previewHostPairs`                  | `[shop host, seller app host]` pairs                                                                                  | Preview deployments of the shop and this app; links between the two stay within a pair. Default none; leave it out unless you deploy both.                                                                                                                                                            |
| `app.stagingHosts`                      | host names                                                                                                            | Staging deployments, for a deployment check of the validated-order compatibility lane. Default none; leave it out.                                                                                                                                                                                    |
| `checkout.underpaymentTolerancePercent` | 0 to 10, a whole number or one decimal (default `10`)                                                                 | How far, in percent, a buyer's sats quote for a fiat-priced item may fall short of its price at your current rate. Accepting an order, the automatic payment check and the invoice amount use it; 0: the order must cover the current price exactly. Sats-priced items always need their exact price. |
| `pricing.rateMaxAgeMs`                  | milliseconds, 30000 to 3600000 (default `300000`, 5 minutes)                                                          | How old an exchange rate may be for your price checks and the prices shown; an older rate counts as none ("Refresh exchange rates…"). Fetched again at 80% of this age. Use the same value as the shop.                                                                                               |
| `inventory.lowStockWarning`             | a whole number from 0 (default `5`)                                                                                   | The Products page marks a listing `<n> left` as a warning at or below this many units; 0: no low-stock warning ("Sold out" still shows).                                                                                                                                                              |
| `listing.currencies`                    | a non-empty list of supported price currencies (`SATS`, `USD`, 29 more fiat codes) (default: all)                     | The currencies the product and shipping editors offer, in that order. A listing priced in a currency left out shows it but can not be published again until its currency is changed ("EUR is not offered here. Choose another currency.").                                                            |
| `listing.defaultCurrency`               | one of `listing.currencies` (default `"USD"`, or the first when USD is left out)                                      | The currency a new product or shipping policy starts in (a product follows the shipping policy's currency when there is one).                                                                                                                                                                         |
| `listing.tags.min`                      | a whole number from 0 to `listing.tags.max` (default `3`)                                                             | Fewest distinct tags a product needs to publish.                                                                                                                                                                                                                                                      |
| `listing.tags.max`                      | a whole number from 1 to 24 (default `24`)                                                                            | Most tags per product.                                                                                                                                                                                                                                                                                |
| `listing.tags.maxLength`                | a whole number from 1 to 40 (default `40`)                                                                            | Longest tag, in characters.                                                                                                                                                                                                                                                                           |
| `listing.tags.recommended`              | `{ min, max }` within `listing.tags.min`..`max` (default `{ min: 5, max: 12 }`)                                       | The tag count the tag editor suggests ("aim for 5–12").                                                                                                                                                                                                                                               |
| `listing.variations.maxAxes`            | a whole number from 1 to 3 (default `3`)                                                                              | Most options (size, colour, ...) per product; "Add option" stops there.                                                                                                                                                                                                                               |
| `listing.variations.maxCombinations`    | a whole number from 1 to 64 (default `64`)                                                                            | Most available combinations per product, and values per option. Existing products with more still open in the editor but can not be published until reduced.                                                                                                                                          |
| `listing.variations.maxValueLength`     | a whole number from 1 to 40 (default `40`)                                                                            | Longest option value, in characters.                                                                                                                                                                                                                                                                  |
| `shipping.blockedCountries`             | uppercase ISO country codes; must keep the locked `AF BY CU ER HT IR KP RU SD SS SY TM UA YE` (default: those)        | Countries the shipping editors (policy, destinations, preview) do not offer. The locked fourteen are fixed in core (no store ships there) and core stops at start-up if one is missing; add codes to block more.                                                                                      |
| `profile.maxLengths`                    | `{ name, displayName, about, nip05, lud16 }`, each from 1 to its ceiling (default and ceiling 50, 100, 500, 100, 100) | The longest value each field of the Profile page accepts, in characters. Core does not allow more.                                                                                                                                                                                                    |
| `messages.maxAttachmentBytes`           | bytes, 1024 to 8388608 (default `8388608`, 8 MiB)                                                                     | The largest file a private message may attach; a bigger one is refused. Files from others are read up to 8 MiB whatever this says.                                                                                                                                                                    |
| `tips.enabled`                          | `true` / `false` (`false` here)                                                                                       | Whether the "Leave a Tip" entry is shown (menu, and on a completed order). `true` needs `tips.lightningAddress` and `tips.recipientPubkey`; without them core stops at start-up naming the missing setting.                                                                                           |
| `tips.lightningAddress`                 | `"name@domain"`, or `null` (default)                                                                                  | The Lightning address tips are paid to (its pay request is `https://<domain>/.well-known/lnurlp/<name>`).                                                                                                                                                                                             |
| `tips.recipientPubkey`                  | 64-character lowercase hex, or `null`                                                                                 | The Nostr public key of the tip recipient. A tip here is a public zap signed by the seller and naming this key; the thank-you waits for a zap receipt that names it.                                                                                                                                  |
| `tips.message`                          | non-empty text                                                                                                        | The public note the tip posts, shown before tipping. Set, it is also the tip dialog's line and the completed-order panel's. Default `"Supporting <app.name>."`.                                                                                                                                       |
| `tips.minSats`                          | a whole number from 1 to 100000000 (default `100`)                                                                    | The smallest tip, in sats; the tip dialog refuses less ("Enter a whole number of at least 100 sats.").                                                                                                                                                                                                |
| `tips.presetsSats`                      | 1 to 6 different whole numbers, each at least `tips.minSats` (default `[111, 1111, 11111]`)                           | The amounts offered as buttons in the tip dialog, in that order; the first is preselected.                                                                                                                                                                                                            |
| `sellerApp.nip89HandlerDTag`            | text, or `null` (default)                                                                                             | The d-tag of this app's NIP-89 handler. `null`: `<clientTag>-merchant`. `VITE_NIP89_MERCHANT_D_TAG` overrides it.                                                                                                                                                                                     |
| `sellerApp.menuLink`                    | `{ href, label }`, or `null` (default)                                                                                | One more link at the end of the menu, opened in a new tab (for example your storefront).                                                                                                                                                                                                              |

`catalog`, `checkout.flows`, `checkout.guest`, `checkout.limits`,
`inventory.lowStockBuffer`, `shipping.strictAddressCountries`, `browse` and
`search` exist in core but are the shop's; this app does not read them.

### Branding: where it lives

| What                 | Where                                                                                                                                                                                                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Store name           | `sell.config.ts` `app.name`; the word "Merchant" after it in titles is in `MerchantProductRoot` in `src/routes/__root.tsx`, `MerchantPublicAboutShell.tsx` and `MerchantHeader.tsx`. Core names the app `"<name> Merchant Portal"` in its NIP-89 handler.                                 |
| Header logo          | `public/images/logo/merchant-logo-full.svg` (only its left part shows in a narrow header); the "merchant" word beside it is in `MerchantBrandLockup()` in `src/components/MerchantHeader.tsx`.                                                                                            |
| Icons                | `public/favicon.svg`, `public/merchant-icon-192.png`, `public/merchant-icon-512.png`, `public/merchant-apple-touch-icon.png`, `public/images/logo/merchant-logo-icon.svg` (also the white avatar fallback), and the kit's defaults `public/images/logo/logo-full.svg`, `logo-icon.svg`.   |
| Colours and themes   | `src/ui/styles/theme.css` (CSS variables per theme; brand colours at the top); theme names and storage key in `sell.config.ts` `brand.theme`; Tailwind colour names in `src/ui/tailwind.preset.js`.                                                                                       |
| Kit brand            | `sell.config.ts` `brand`, passed to the kit by `<BrandProvider>` in `src/main.tsx`: the onboarding link on the sign-in screen, wallet links beside "Open Lightning wallet" (`"cash-app"`), theme names and storage key, links about the public media server. Neutral here (none of them). |
| Fonts                | `src/ui/styles/typography.css`, `src/ui/assets/fonts/`.                                                                                                                                                                                                                                   |
| Document title, meta | `sellerHead()` in `vite.config.ts` writes the title, description, Open Graph and Twitter tags from `app.name`, and the canonical URL from `app.sellerAppUrl`; `public/manifest.webmanifest` has its own name.                                                                             |
| Page titles          | `getPageTitle` in `src/routes/__root.tsx` (one line per route).                                                                                                                                                                                                                           |
| Sign-in screen       | `ConnectGate` in `src/routes/__root.tsx` and `src/components/SignerSwitch.tsx` (tagline, logo).                                                                                                                                                                                           |
| Menu                 | `commerceNavItems` and `InformationNavLinks` in `src/components/MerchantHeader.tsx`; the extra link is `sellerApp.menuLink`.                                                                                                                                                              |
| About page           | `src/routes/about.tsx` (text, protocol list) and `src/ui/components/AboutPagePanel.tsx` (layout); the repository comes from `VITE_SOURCE_URL`.                                                                                                                                            |
| Legal pages          | `src/routes/privacy-policy.tsx`, `src/routes/terms-of-service.tsx`: placeholders saying the store has not published its policy or terms yet. Replace them with the store's own before taking orders.                                                                                      |

### Protocol names are not branding

Some names in core look like the brand but are the shared data format every
shop and seller app read and write: tag names and d-tags such as
`conduit_shipping_table`, `conduit-shipping-policy`, the `conduit` order
extension tag and the `conduit-order-notification` message subject. Core
fixes them; they are not settings. Do not rename or configure them: a
renamed one breaks orders and shipping with every other app and with the
data already on relays.

## What the screens use from core

Everything below is imported from `@conduit-markets/core` unless a path is given.
These are what the screens already call; use them, and the rest of what
`@conduit-markets/core` exports, rather than anything lower.

- **Session and sign-in** (`src/main.tsx`, `src/routes/__root.tsx`):
  `AuthProvider`, `ConduitSessionProvider` (`appId="merchant"`), `useAuth`,
  `useConduitSession`, `useNip07Availability`. `MerchantReadinessProvider`
  and `MerchantPaymentAutomationProvider` wrap every signed-in page.
- **Setup readiness** (dashboard, menu badges): `useMerchantReadinessState`.
- **Products and stock** (`src/routes/products.tsx`, with
  `src/components/Product*.tsx` and `src/lib/product*.ts`): reads with
  `fetchMerchantProducts`, `getCachedMerchantStorefront`,
  `prepareProductCatalog`; the form rules (`validateProductPublishForm`,
  `canSubmitProductForm`, `normalizePublishableProductPrice`,
  `parseProductStockInput`, the `*ProductVariation*` helpers,
  `ProductDraftStore`); images with `useProductImageUpload` and
  `prepareProductImages`.
- **Publishing**: `signAndPublishProductWriteBundle` signs a listing (or a
  family of variations) and publishes it; `deliverSignedProductWriteBundle`
  and `repairSupersededStagedProductWrite` retry a delivery;
  `buildProductRemovalDeletionTargets`, `deliverQueuedProductDeletion` and
  `getPendingProductDeletionJobs` delete. `startProductListingDeliveryWorker`
  and `startProductDeletionDeliveryWorker` (in `src/main.tsx`) keep
  delivering queued writes while the app is open. Before the first listing,
  publishing needs a private inbox: `useInboxDeclaration`,
  `usePrivateInboxSetup`, `privateInboxSetupAllowsPublish`
  (`src/components/ProductInboxReadinessDialog.tsx`). The Lightning address
  check is `getProductPaymentSetupState`
  (`src/components/ProductPaymentSetupNotice.tsx`).
- **Orders** (`src/routes/orders.tsx`): four hooks, in this order:
  `useMerchantOrders()`, `useMerchantOrder(orders, selected)`,
  `useMerchantOrderStock(order)`, `useMerchantOrderActions(orders, order,
stock)`. The buttons an order offers come from core
  (`getMerchantOrderActions` behind `useMerchantOrder`):
  - before acceptance: **Accept order** or **Decline order** (decline
    cancels). Accepting reserves the order's items in stock on this device
    and republishes the affected listings with the lower stock;
  - **Generate & send invoice** (sources: a wallet in Wallets, the
    profile's Lightning address, a browser wallet, NWC, or an invoice
    pasted by hand, then **Validate & send invoice**) and **Resend same
    invoice**: `createInvoiceMutation`, `retryInvoiceMutation`;
  - **Confirm payment**: offered once the buyer's payment proof or
    payment report has arrived, and as **Confirm payment received** beside
    the invoice form of an accepted order with no invoice yet (a payment the
    seller checked in their own wallet); both ask for confirmation first
    (`runPrimaryAction`, then `confirmPayment`). The automatic check (see
    Wallet below) confirms from the receiving wallet instead;
  - after payment: **Add shipping details** (`shippingMutation`) when the
    order ships, then **Mark delivered**; for orders that do not ship,
    **Confirm delivery** (status `complete`);
  - **Cancel order** (asks first; `confirmDestructive`): releases the
    stock acceptance reserved, on this device, and republishes the
    listings. **Reopen order** (asks first; `confirmReopen`) returns a
    cancelled order to the status it had and reserves that stock again;
  - stock by hand for the selected order: `updateStock`,
    `retryStockDelivery`, `republishStock` from `useMerchantOrderStock`
    (`src/components/OrderStockPanel.tsx`);
  - a message on the order: `noteMutation`.
    Status, trust and display helpers: `buildOrderStatusTimeline`,
    `getPaymentEvidenceLabel`, `useShopperTrustEvidence`,
    `getMerchantOrderSelection`, `sortMerchantConversations`.
- **Messages** (`src/routes/messages.tsx`): `useCommerceInbox`,
  `useInboxDeclaration`, `useProfiles`, `createParticipantMessageRumor` with
  `sendAccountInboxRumor`, `publishPrivateMessage`,
  `markDirectMessageConversationRead`, `useOptimisticConversationMessages`.
- **Shipping** (`src/routes/shipping.tsx`,
  `src/components/MerchantShippingPolicyEditor.tsx`):
  `fetchMerchantShippingSettings`, `publishMerchantShippingSettings`,
  `loadShippingConfig`, `saveShippingConfig`; the shipping policy with
  `fetchMerchantShippingPolicy`, `publishMerchantShippingPolicy`,
  `withdrawMerchantShippingPolicy`, `previewShippingPolicy`.
- **Wallet and automatic payment confirmation** (`src/routes/wallet.tsx`):
  `useMerchantPaymentAutomation` (its `wallets`, `canVerifyPayments`,
  `run`, `retry`), `useWalletBalanceUpdates` from
  `@conduit-markets/core/react/useWallets`, `useWalletAddress` from
  `@conduit-markets/core/react/useWalletAddress`, and the kit's `Wallets`. With a
  receiving wallet connected over Nostr Wallet Connect, the app checks each
  open invoice created with that wallet (on Orders, "My receiving wallet",
  in this browser) and publishes the payment confirmation when the wallet
  shows it paid. It runs only while the app is open; every other payment,
  pay-now orders included, is confirmed by hand.
- **Network** (`src/routes/network.tsx`): `useAccountNetworkSettings`,
  `useCommerceInbox`.
- **Profile** (`src/routes/profile.tsx`): `useProfile`, `useUpdateProfile`,
  `profileToFormValues`, `profileFormToUpdatePayload`.
- **Dashboard** (`src/routes/index.tsx`): `getMerchantStorefront`,
  `getMerchantConversationList`, `getMerchantConversationQueue`,
  `loadReceivedOrSentOrderMessageRows`, `useDisplayBtcUsdRate`.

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

**Rename and rebrand the store.** Set `app.name` in `sell.config.ts` (the
same as your shop's), and `app.sellerAppUrl` once the app has its address;
the page title and social-card tags follow. Change `name` and `short_name`
in `public/manifest.webmanifest` and, if you like, `SELLER_DESCRIPTION` in
`vite.config.ts`. Replace the placeholder files in `public/images/logo/` and
the icons, and the "merchant" word in `MerchantBrandLockup()`. For colours,
change the brand variables at the top of `src/ui/styles/theme.css` (for
example `--brand-purple`, which drives `--primary-500`).

**Pair with your shop.** Copy the shop's `app` block into `sell.config.ts`
(or the other way round) so both carry the same `name`, `clientTag`,
`shopUrl` and `sellerAppUrl`, and use the same default relay.

**Link the menu to your storefront.** In `sell.config.ts`:
`menuLink: { href: "https://shop.example.com/", label: "Your shop" }`.

**Publish your terms and privacy policy.** Replace the placeholder pages in
`src/routes/terms-of-service.tsx` and `src/routes/privacy-policy.tsx`. They
render without the header; keep links out of them as plain `<a href>`.

**Turn tips on.** In `sell.config.ts` set `tips.enabled: true`,
`tips.lightningAddress` to the Lightning address that receives them and
`tips.recipientPubkey` to the recipient's Nostr public key (hex), and
optionally `tips.message`. Tips go only there; core has no tip address of
its own.

**Add a page.** Create `src/routes/<name>.tsx`:

```tsx
import { createFileRoute } from "@tanstack/react-router"
import { requireAuth } from "../lib/auth"

export const Route = createFileRoute("/<name>")({
  beforeLoad: () => {
    requireAuth()
  },
  component: Page,
})

function Page() {
  return <h1 className="text-2xl font-semibold">Title</h1>
}
```

Leave out `beforeLoad` for a page anyone may open. `bun run typecheck`
regenerates the route tree. Add its title to `getPageTitle` in
`src/routes/__root.tsx` (otherwise the tab says "Not Found"). To put it in
the menu, add `"/<name>"` to `CommerceNavRoute` and an entry to
`commerceNavItems` in `src/components/MerchantHeader.tsx` (an icon from
`lucide-react`).

**Change how an order looks.** The order list rows are
`src/components/OrderListItem.tsx`, the items card
`src/components/OrderItemsCard.tsx`, the stock panel
`src/components/OrderStockPanel.tsx`; the order detail and its action
buttons are in `OrdersWorkspace` in `src/routes/orders.tsx`. Change text, markup and
classes freely; keep the hook calls and the handlers they pass on (see
Rules).

## Rules

- **No direct relay, database or wallet access from the app.** Do not
  import `SimplePool`, `Relay` or `WebSocket` code, `dexie` or `indexedDB`,
  `@getalby/sdk` or `window.webln` in `src/`. Use core's hooks and functions
  (the list above, and the rest of what `@conduit-markets/core` exports). If
  something you need is not there, say so; do not work around it.
  `localStorage` holds display preferences only (order sort, the product
  draft return path); never keys, wallet data, orders, payments or stock.
- **Never mark an order paid without evidence.** Payment is confirmed only
  through core: by hand with "Confirm payment", which core offers once the
  buyer's payment proof or report has arrived, or with "Confirm payment
  received" on an accepted order before any invoice, after the seller checked
  their wallet; or automatically when the receiving wallet shows the invoice
  paid.
  Do not add a way to set an order paid, change its status around these
  actions, or publish an order status yourself.
- **Acceptance binds an order to the signed listing price.** Core refuses an
  order whose lines quote less than the listing and fills in the invoice
  amount only for an order bound that way, never from the buyer's own total.
  "Confirm payment" accepts a lower price only after its dialog showed
  `paymentPriceWarning`. The automatic payment check accepts an order the
  same way before confirming it, and leaves an order acceptance refuses for
  the seller to confirm by hand (`run.message` says why). Do not fill the
  invoice amount from the order yourself.
- **Never change payment, order or stock logic.** Accept, cancel and reopen
  move stock and republish listings inside core; do not reproduce or skip
  those steps in the screen.
- **The orders screen uses four core hooks.** `src/routes/orders.tsx`
  takes its orders and every order action from `useMerchantOrders`,
  `useMerchantOrder`, `useMerchantOrderStock` and `useMerchantOrderActions`.
  The money-path rules (who may invoice, confirm, ship, cancel or reopen,
  the stock moves, and the session checks around each step) live in core
  behind them. You may change the screen's text, markup and classes, and
  what it shows from the hooks' results.
  - Do not reorder the hook calls, or call one conditionally:
    `OrdersWorkspace` calls `useMerchantOrders`, selects the order, then
    `useMerchantOrder`, `useMerchantOrderStock` and
    `useMerchantOrderActions`, each with the results of the ones before it.
    Their effects run in that order.
  - Keep the `key` on `<OrdersWorkspace>` (the signed-in account). It
    resets every order form and pending action when the account changes.
  - Start order actions only through the hooks' results
    (`runPrimaryAction`, `confirmDestructive`, `confirmReopen`,
    `confirmPayment`, the `*Mutation.mutate` calls already in the screen,
    and the stock handlers); keep the confirmation dialogs in front of
    confirm payment, cancel and reopen. If a request needs one changed,
    stop and say so.
- **Keep the start-up work in `src/main.tsx` and the providers in
  `src/routes/__root.tsx`.** `./env` stays the first import; do not remove
  or bypass `ProductDeliveryWorkers`, `deleteRetiredBrowserDatabases`,
  `pruneShopperTrustSnapshots`, `MerchantReadinessProvider` or
  `MerchantPaymentAutomationProvider`. If a request needs any of it
  changed, stop and say so.
- **Do not edit `node_modules/`.** A new core is a new version of
  `@conduit-markets/core` in `package.json`.
- **Test on a local relay only. No test data on public relays.** Try
  products, orders and payments in mock mode on the local relay
  (`bun run relay`, `bun run dev:mock`). Never publish test listings or
  test orders with a real relay in `.env`. Deleting a Nostr event does not
  erase it.
- **No secrets in the repository.** Keys (`nsec...`), wallet connection
  strings (`nostr+walletconnect://...`; they can spend from the wallet) and
  `.env` stay out of git, code, logs and screenshots. Use throwaway keys
  for testing.
- **Do not edit `src/routeTree.gen.ts`.** It is generated.

## Verify a change

1. `bun run check` passes.
2. Manual run in mock mode (see "Try it without real money"): the sign-in
   screen loads with no error in the browser console; sign in with a
   throwaway key; Home, Products, Orders, Wallets, Shipping and Messages
   open; create and publish a product (it appears on Products). Going
   further (receiving, invoicing and completing an order) needs a shop on
   the same local relay with the same `app` settings.
