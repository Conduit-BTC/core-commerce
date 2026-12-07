# Batch 30 fix-up after Devin's review (PR #77)

Work in `/home/exedev/cc-ki30` (branch `known-issues-30`, head = batch 30
plus merges of the batch 28 and 29 fix-ups, committed; `bun install` done).
Same rules: never commit, push, stash, reset or switch branches; never touch
the index; no dev servers or relays (keep ports 3000/3001/7777 free); no
public relays; no agents; no GitHub posts; no `api:update` (608); no
dependency changes; no `.github/`; don't edit known-issues.md or
decisions-log.md. Fail-before evidence per fix (large finite values for
timers). Version 2 is not released yet, so it may still change (keep the
"exactly these additions" test honest).

## 1. Pruning must not revive a retired Lightning address (red, money path)

Devin 4753861996 (`profile-repository.ts` ~111): the profile table holds
both display data and the newest signed profile the device has seen per
account. `getProfiles` loads that signed profile even on a forced refresh,
and `mergeProfileEvents` uses it to reject older signed profiles from
relays. Pruning deletes it for merchants without a protected local order;
if checkout relays then return only an older profile, `readFreshMerchantLud16`
/ `hasFreshProfilePaymentAddress` accepts its obsolete Lightning address.

Fix: separate evictable display data from durable signed-profile authority.
Keep, for every account the device has seen, enough of the newest signed
profile to reject a superseded one: at least its `created_at` and event id
(a small table or a kept row that pruning never deletes; adding a table or
index to version 2 is fine, update the schema test). `mergeProfileEvents`
and the forced payment read consult it, so an older profile, including one
whose newer version removed the address, is rejected after the display row
is evicted. Test as Devin asks: evict the display row, then a payment-profile
read against stale relay evidence (older profile with an address) must not
accept the old address. Fail-before: the current prune.

## 2. A finished job with a stale `pendingSince` takes retry slots (yellow)

Devin 4753862330 (`product-shipping-outbox-repository.ts` ~102): a version-1
tab that records the final acknowledgment spreads the stored row and keeps
`pendingSince`; `listPendingIds` lists it and `deliverPendingProductShippingJobs`
spends a retry slot. Reconcile indexed candidates against their
acknowledgment state before the retry budget is allocated (read only the
candidates, never a full scan) and repair stale keys in a write transaction
that re-reads current rows. Test a version-1 read/spread/put of an existing
row with `pendingSince` (not only an insert without it).

## 3. Open seller orders lose buyer profiles (yellow)

Devin 4753862626 (`profile-repository.ts` ~110): pruning protects only order
lifecycles (buyer side). A seller's received orders live in the commerce
inbox, so a buyer with an open order can be evicted and order search by
buyer name stops working. Include participants of open orders in the
signed-in seller's inbox projection in the retention set, through the
existing order-status projection and within the inbox's protected storage
boundary. Test a received order with no local payment lifecycle.

## 4. First access bypasses the upgrade notice (info)

Devin 4753862845 (`database.ts` ~249): when an older bundle first opens an
already-upgraded database, Dexie retries without a version and
`watchDatabaseConnection` reports `open` without checking. In this build,
when the installed version is higher than the highest version this code
declares (a future bump opened by this older bundle), report `replaced`
so the notice shows. Test.

## 5. Profile paging buffers every index key (info)

Devin 4753863122 (`profile-repository.ts` ~41): `forEachCachedProfilePage`
loads and sorts all keys before the first page. Page through the
`cachedAt` index newest-first without loading every key (Dexie reverse
order with limit/offset or a cursor); keep the same order (ties by pubkey)
or explain any change. Test the order is unchanged.

## Report

Per item: change, diff stat, tests and fail-before, the schema additions
now in version 2, check tails (gate fast, typecheck:tests, template:check,
conduit:check, eslint/prettier), a one-line reply per comment (ids above),
and the known-issues lines to add.
