# Known issues

Bugs and rough edges found during the restructure and deliberately not fixed
yet. Money-path items are in `money-path-findings.md` and are not repeated
here.

## From the order and payment runs

- Mock mode has no buyer payment path: the fake invoice is rejected by the
  buyer app.
- The merchant's automatic payment confirmation cannot match a pay-now
  invoice. It only looks up invoices the merchant app created itself. The
  Wallets page then says "The wallet could not check pending invoices"
  although the wallet was never asked.
- At least one wallet provider (coinos, over NWC) returns an internal ID in
  place of the payment secret, so a buyer's proof can never be verified with
  it.
- Verification of a buyer's payment proof is untested with a real wallet. The
  two-account payment run proved that money moved, but not that a proof can
  be verified, because coinos returned an internal ID instead of a payment
  secret. It still needs a run with a wallet that returns one.
- The buyer is not told when their receipt carried no verifiable proof.
- "Retry acceptance publication" is always shown on an accepted order.
- The buyer's order header says "Waiting for merchant" after the merchant has
  confirmed.
- Pay-now says "Merchant returned a Lightning invoice" when the Lightning
  address provider did.
- "Some recent order updates may be missing" and "Finish order recovery" flash
  right after a successful payment.
- The order notification links to `sell.conduit.market` from a local build.
- The Lightning address is published lowercased.
- The product form only says an image URL must be https once one is typed.
- The buyer app sends 2 to 3 wallet requests on each visit to cart, checkout
  or orders.
- The merchant wallet card says "Used for spending at checkout".
- The merchant header shows "Loading profile" indefinitely when no profile
  exists.
- The market dev server binds to the LAN by default.
- One load of the merchant Orders page hung past 30 seconds; not reproduced.

## From the automatic inbox work

- Not yet exercised in a browser.
- Two tabs checking out at once can each sign an inbox list.
- Checkout now waits for the inbox lookup (cached 5 minutes when present;
  otherwise up to about 9 seconds).
- A pending inbox publication can only be retried from Network settings.
- Two comments still say Network settings is the only place that publishes
  the inbox list.

## From the root splits

- `bun run smoke:nip42` fails, and failed before the restructure.
- `VITE_LIGHTNING_NETWORK` is not validated; an unknown value makes every
  invoice a network mismatch.
- The relay-map banner prints to the console in production builds.
- Core still reads the environment directly in `build-info.ts`,
  `pricing/rates.ts` and `context/AuthContext.tsx`.
- `protocol/` holds four module-level caches besides the verified-event table,
  against the blueprint's "one table" rule.
- Nine type-only imports still point out of `protocol/`.

## Reported by the other refactor's notes, not yet checked here

- A listing with an unknown or duplicated visibility tag is treated as public.
- A listing with no price tag displays as 10 USD but sorts as 1 sat.
- A cart storage failure leaves the tab in memory-only mode until reload.
- One refused cart line hides the whole cart.
- Fiat decimal places come from the browser, so some currencies can differ
  100-fold between browsers.
- Cart-to-saved-order matching can miss, allowing a second order.
- A recipient's inbox list can make the sender connect to a private network
  address. Check this first, since inbox lists are now created automatically.
