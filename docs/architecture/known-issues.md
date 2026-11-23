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

## From the storage step

Noticed while moving the database code; none was caused by the move unless it
says so.

- The old `conduit` database stays in any browser profile that ran an earlier
  build, including its wallet credentials, orders and messages. Nothing
  deletes it.
- Browser storage that pairs with database rows (for example the cart cut-over
  marker in localStorage) was not checked against the new, empty database.
- `recoverMerchantInventoryProduct` reads `input.db` twice instead of once; a
  caller that swapped the handle mid-call would see a difference. No caller
  does.
- Local profile search scans the first 5,000 cached profiles in pubkey order,
  not the most recent, and the profile cache is never pruned; past 5,000 rows
  the rest are silently skipped.
- The seller lookup in profile search loads whole product rows only to collect
  their pubkeys.
- Saving a follow list as "best effort" still fails when the first read of the
  stored row fails: the read happens before the try block, so the call rejects
  even when the write is not required.
- `dedupeUrls` (protocol/network/cached-relay-list.ts) duplicates
  `uniqueRelayUrls` (protocol/network/relay-url.ts).
- `legacy/index.ts` exports `./follows` twice.
- A stored account-network row that fails normalisation throws inside the live
  subscription's handler; `onError` is not called and the error surfaces as an
  unhandled rejection.
- Recording an inbox cut-over readback rethrows on an unverifiable stored row,
  while the batch merge and the relay-list reconcile treat such a row as
  absent and overwrite it.
- The account-network mutation repository reads its three tables before the
  transaction outside any transaction, and only rejects changed signed events;
  the owner and inbox repositories reject any change to the row.
- A stage with no publish targets throws a plain Error, not the typed
  `no_publish_targets` error.
- Three pubkey normalisers, three timestamp assertions and three
  same-signed-event comparisons duplicate each other across the
  account-network files.
- The shipping tombstone write compares stored rows with re-verified rows by
  JSON text, so a stored row whose signed event has its properties in another
  order makes every later write for that id fail with "changed during read".
- storeCachedProducts notifies revision observers inside its transaction,
  before the write; when the write then fails, subscribers have been told of a
  revision that was not stored.
- fetchMerchantShippingSettings can report a stored event as retained after
  the row was deleted between its two reads.
- Loading cached products or tombstones with an empty author list returns
  every row.
- Product tombstone reads also load and verify shipping tombstone rows (same
  table) before discarding them.
- Two `uniqueStrings` helpers with different behaviour (one sorts, one trims
  and drops empties) and two near-identical tombstone selectors now sit in
  protocol/shipping and protocol/catalog.
- recordPrivateDelivery does not check claim ownership: after another tab
  takes the claim mid-publish, the losing tab still writes the job and state
  into the row; only the release then fails, and that error hides the publish
  error.
- recordPrivateDelivery saves the publisher's delivery object unfiltered, so a
  relay outside the plan stays in the saved successful relays.
- An exact replay that gets no acknowledgement overwrites the leg's saved
  delivery with the empty outcome while the row stays accepted.
- A first leg that settles with no acknowledgement releases the claim for the
  whole job although later legs have not been attempted.
- A saved paid confirmation asked for again with another delivery mode throws
  "Saved paid confirmation binding changed" (delivery is checked on read but
  is not part of the intent hash).
- CommerceInboxStore.deleteRecords writes tombstones and then updates records
  one by one outside any transaction, and writes a tombstone for whatever
  author is passed.
- A complete recent window on a relay with no stored range writes no range
  row, so that relay is missing from the history ranges until a partial window
  or an older page.
- Two checks can never fire: the "belongs to another account" check in
  retryPrivateDeliveries and the heartbeat's check of its own lost flag.
- Listing delivery runs its relay pairs concurrently and rejects on the first
  failure while the other pairs keep running; they can still publish and write
  outcomes after the caller saw the error and the lock was released.
- Deletion delivery: when the lease is lost mid-run a non-ACK outcome is
  dropped but the relay stays pending with the attempt counted, and the
  rejection backoff no longer applies.
- In the outbox insert race with a different plan the caller gets the raw
  Dexie ConstraintError, not the "already exists with a different immutable
  intent" error.
- A listing job becomes delivered once one relay has every event; its other
  pending pairs drop out of the pending list.
- The current-revision check lives only in the Dexie claimReplayAttempt; an
  injected repository without that method publishes with no local product
  revision check.
- The shipping outbox snapshot reads each frontier row twice and scans the
  whole write-intents table; listPendingIds loads the whole shipping outbox
  including finished jobs.
- Clone and signed-event comparison helpers exist in near-identical copies
  across protocol/catalog, protocol/shipping and protocol/kernel.
- The order relay delivery repository's update writes the row back even when
  the updater returns it unchanged, so every refused begin or retry is a
  write.
- An order delivery retry that finds no admissible relay still takes the lease
  and increments the retry count although nothing was attempted.
- beginOrderRelayDeliveryAttempt reports "could not acquire its staged relay
  plan" when the real cause is the session changing inside the update.
- acceptMerchantOrder runs the same tombstone query once per order item and
  reads each product row three times, the first two outside any transaction.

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
