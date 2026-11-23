# Retained regression suite

Run `bun test` from the repository root. CI runs the same command on Linux;
the build job depends on it. Bun fails when no tests are discovered. Do not
add `--pass-with-no-tests`, skipped cases, or success-only test placeholders.

The suite intentionally covers a small set of payment and recovery risks:

| File                             | Cases | Protection                                                                                               |
| -------------------------------- | ----: | -------------------------------------------------------------------------------------------------------- |
| `payment-proof.test.ts`          |     5 | Missing, malformed, reported, disputed, or failed payment evidence cannot establish payment.             |
| `order-payment-recovery.test.ts` |     4 | Live proof ownership, expired proof recovery, and recoverable state during storage failures.             |
| `wallet-migration.test.ts`       |     5 | Verified replacement before legacy deletion, invalid/colliding data, concurrent migration, and rollback. |

`commerce-product-selection.test.ts` adds five local selection cases for browse
visibility, shared family context, revision/deletion
reconciliation and deterministic source merging. These use projected records;
they do not establish signature admission, relay delivery or checkout authority.

`commerce-product-cache.test.ts` adds eight local cache cases using ordinary signed
listings/deletions and Dexie with in-memory IndexedDB. They cover round trips,
revision/provenance retention, failed-save observers, deletion retry/concurrency
and exact-family reads—not public relay delivery or browser cross-tab behavior.

`guest-project-tip.test.ts` adds seven payment-boundary cases for ordinary guest
Lightning tips, including fixed recipient, amount, network, expiry and signature
checks.
`legacy-anonymous-payment-retry.test.ts` adds three cases for accepted-order
continuation, failed-attempt private recovery, and preventing replacement of an
invoice already awaiting payment. It uses the real payment service and atomic
lifecycle updates against in-memory IndexedDB, with provider responses simulated.

`packages/core/tests/pricing-display.test.ts` covers feed boundaries:
direct display lookup/failover, isolated query/storage caches, saved-estimate
fallback, no issuance requests despite stale URL settings, and separate historical
policy caches. It uses simulated provider responses and React server rendering,
not browser or funded checks.

The other `packages/core/tests/*pricing*.test.ts` cases cover versioned pricing
digests, fixed historical observations, the effective 1% conversion bound,
ordinary signed shipping, old signed recovery and managed rollout selection.
Provider fixtures and local arithmetic do not prove funded/offline settlement.

`pricing-issuance-retirement.test.ts` prevents retired issuance endpoints, clients
and the Worker workspace from returning to shipping source; its scan requires the
checkout and rate owners to be present rather than accepting an empty scan.

The recovery tests use real local signatures/encryption and the real repository
with in-memory IndexedDB. Provider and relay responses are simulated. Wallet
migration uses an in-memory transactional store. This is not evidence of real
provider settlement, public relay delivery, browser persistence, device recovery,
or production health.

`profile-display-relay-scope.test.ts` checks ordinary display relay selection,
unchanged strict/payment sources and retained profile frontiers with simulated relays.
It does not measure live relay traffic, availability or latency.

`packages/core/tests/commerce-product-reads.test.ts` adds eight storefront read
cases for cached filtering and family management, partial live coverage, signed
deletions during relay and cache-write awaits, failure fallback and authority
cancellation. These exercise the retained commerce facade with signed fixtures,
in-memory IndexedDB and network guards; they do not establish public relay or
browser persistence behavior.

`packages/core/tests/commerce-profile-reads.test.ts` exercises profile reads
through the commerce facade using signed kind-0 fixtures, in-memory IndexedDB
and network guards. It covers display-cache expiry and owner refresh, retained
frontiers during refresh and concurrent writes, address removal and malformed
profiles, provisional progress, strict and payment relay completion, exact
signed payment evidence and authority cancellation. These offline cases do not
establish live relay delivery, browser persistence or funded settlement.

`packages/core/tests/commerce-product-detail-reads.test.ts` exercises live and
cached detail lookups through the commerce facade with signed listings and
deletions, in-memory IndexedDB and network guards. It covers references,
variation-family selection, visibility, cached batches, revision/deletion
selection, fallback evidence, transport degradation and revoked-authority error
propagation. Repeated observations of the same signed variation must not make
its family conflict with itself; distinct conflicting variations remain refused.
These display reads and offline tests do not establish checkout availability,
public relay delivery, browser persistence or funded settlement.

`packages/core/tests/commerce-conversation-projections.test.ts` characterizes
conversation reads through the retained commerce facade. Its 38 offline cases
cover participant and role isolation, summary previews and status, deterministic
ordering, direct-message transport separation, unread counts, complete content,
and inbox freshness/degradation metadata. Fixtures and a fake inbox owner avoid
network access; these cases do not establish live delivery or payment settlement.

Ten further `commerce-product-selection.test.ts` cases cover pure live-family
coverage: parent identity, simple products, degraded reads, exact selected
revisions, missing members, newer cached revisions, unrelated families and
source-provenance union. Three facade detail cases characterize absent or older
live parent/child evidence and pass before and after consolidation. These tests preserve
conservative local selection; they do not establish relay completeness or
checkout action authority. An additional exact-batch case checks complete
versus missing-live-sibling coverage through `getProductsByIds`.

`packages/core/tests/commerce-marketplace-reads.test.ts` adds 29 offline cases
through the retained Marketplace facade. Signed fixtures cover empty scopes,
ranked relevance/family projection, cache-seed failure, partial/capped metadata,
authority cancellation, signed deletion/revision observations and serialized
progressive persistence. A final deletion-frontier callback precedes propagation
of a final write failure. Two exact/ranked frontier cases preserve newer signed
cached terms against lagging live revisions without granting fresh action evidence.
Cache admission controls reject forged signatures/identity and rebuild projected
terms from admitted signed bytes. These cases preserve display-read behavior; they do
not establish exact checkout action authority, live relay delivery or settlement.

`packages/core/tests/owner-policy-rulings.test.ts` pins three values the owner
ruled on 2026-11-22 that the two apps had decided differently: the product and
shipping editors fall back to USD, the main product form refuses a title over
200 characters, and the profile form schema enforces core's field lengths.

## Isolated browser checks

`tests/browser/README.md` documents the shared headless/headed Playwright suite.
It runs the shared public-feed read owners in an isolated local test app with
synthetic signed fixtures. External page HTTP/WebSockets are denied; no normal
Chrome profile or funded wallet is used.

## Scope and rebuilding

The larger suite is available in Git at
`d98234133c78075faafd6e6d58e24a0f472ffe33`, before the test reduction. Removed
coverage includes UI/layout, source-shape contracts, general protocol/auth,
catalog, messaging, broad persistence migrations, and additional payment and
recovery scenarios. The retained tests do not provide equivalent coverage.

Keep useful fixtures only when a retained case imports them. Add future cases
from intended behavior and concrete regression risk in the simplified product;
use historical tests to find missed failures, not to reproduce old implementation
structure or meet a coverage percentage. Browser validation belongs on Linux.

Changes affecting signing, payments, recovery, or stored data require a
maintainer-owned validation plan identifying manual/provider/device checks the
suite cannot establish. A passing build or these tests is not release approval.

## Characterisation tests for the money paths

Files named `*.characterization.test.ts` pin what checkout, order payment,
invoicing and order acceptance do today, ahead of the restructure (see
`docs/architecture/plan.md`). They describe current behaviour and do not judge
it: a case whose name starts with `PINNED` records behaviour that looks
surprising or risky, so that changing it is a deliberate decision with a test
edit to show for it. When one of these fails after a move, the move changed
behaviour.

| File                                                                     | Cases | Pins                                                                                                                     |
| ------------------------------------------------------------------------ | ----: | ------------------------------------------------------------------------------------------------------------------------ |
| `packages/core/tests/order-lifecycle.characterization.test.ts`           |    72 | Buyer payment lifecycle: create, claim, invoice, paid, failed, ambiguous, reconcile after reload, proof delivery, leases |
| `packages/core/tests/merchant-order-acceptance.characterization.test.ts` |    63 | Merchant inventory and order acceptance: single debit, replay, refusals, evidence sealing, stock revision publication    |
| `packages/core/tests/order-messages.characterization.test.ts`            |    62 | Wire format of each order message type, and which messages make an order accepted, invoiced, paid, shipped, cancelled    |
| `packages/core/tests/shipping-allocation.characterization.test.ts`       |     7 | Whole-sat shipping allocation, remainder order, error cases                                                              |
| `tests/order-payment-service.characterization.test.ts`                   |    11 | Buyer payment service entry points against a simulated wallet and LNURL provider                                         |
| `tests/merchant-invoice.characterization.test.ts`                        |    21 | Merchant invoice creation, delivery fence, retry and invoice sources                                                     |
| `tests/order-paid-derivation.characterization.test.ts`                   |    20 | What counts as "paid" on the buyer's Orders page and in the merchant's queues, and that an invoiced order is in progress |
| `tests/checkout-pricing.characterization.test.ts`                        |     4 | Checkout totals for sats-priced items                                                                                    |

They use the real Dexie schema over in-memory IndexedDB, real signatures and
real signed BOLT11 fixtures. Wallets, LNURL providers and relay publishing are
simulated. They are not evidence of settlement, relay delivery or browser
behaviour.
