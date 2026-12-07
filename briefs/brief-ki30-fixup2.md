# Batch 30, second fix-up after Devin's re-review (PR #77)

Work in `/home/exedev/cc-ki30` (branch `known-issues-30`, head 6eaa1461,
clean, committed; `bun install` done). Rules: never commit, push, stash,
reset or switch branches; never touch the index; no dev servers or relays
(keep ports 3000/3001/7777 free); no public relays; no agents; no GitHub
posts; no `api:update` (608 root names); no dependency changes; no
`.github/`; don't edit known-issues.md or decisions-log.md. Each fix needs
fail-before evidence (use large finite timer values, never Infinity).
Version 2 of the database is not released, so it may still change; keep
the schema test honest.

Background: the first fix-up (35e38f55) added the never-pruned
`profileFrontiers` table. Before pruning deletes a profile row it saves
that row's event id and time. `readStoredProfiles` in
`platform-web/storage-dexie/profile-repository.ts` returns the frontier
(no content) when it is newer than the row, so reads and writes reject an
older profile. Pruning never deletes the signed-in account or either party
to a local order that isn't completed or cancelled, or buyers of the
signed-in seller's open received orders. A tab still running version-1
code doesn't know about frontiers and can write an older profile row after
a prune (the logged cross-version case).

## 1. Payment retry checks must see the frontier (money path)

Devin 4754862463 (`profile-repository.ts` ~134): `createSelectedProfileContext`
leaves out the frontier's event id and time when pruning removed the
content. Retry admission (`assertOrderPaymentProfileAdmission` in
`engine/shop/order-payment-service.ts` ~955-999) accepts an "unavailable"
profile. The final check `fenceClaimedOrderLifecyclePaymentAuthority`
(`platform-web/storage-dexie/order-lifecycle.ts` ~746-780) reads only
`db.profiles`. So when the device has seen a newer merchant profile than
the stored row (row pruned, or rewritten older by a version-1 tab), a retry
can pay the order's saved Lightning address without the newer profile
being taken into account.

First trace and state which states are reachable: row missing with a
frontier; row older than the frontier; each for retry admission
(`loadSelectedProfileContext`, `checkOrderPaymentAddressUpdate` and its
network read) and for the final fence. Then fix it so that a known newer
profile whose content this device doesn't have is never treated as
"unavailable, go ahead". Both the admission load and the fence must read
the frontier in the same transaction as the row; the fence's transaction
must include `db.profileFrontiers`. That case must stop the payment before
any wallet call with a clear message (reuse an existing one where it fits,
e.g. the address-changed message, or add one in the same style), unless a
fresh read in the same attempt returned a profile at least as new as the
frontier. In that case use that profile as today. Keep a device that has
never seen the merchant's profile (no row, no frontier) behaving exactly as
it does now. Tests:
- a retry where the merchant row is pruned and a frontier exists, with
  relays returning only an older profile that still has the saved address:
  no payment attempt;
- the same with the row rewritten older than the frontier;
- the final fence alone with a frontier newer than the row;
- no row and no frontier: unchanged.
Each must fail before the fix. Check the other callers of
`createRetainedSelectedProfileContext` / `createSelectedProfileContext` and
of `db.profiles.get` on payment paths (order first, pay now, invoice
payment, zap) for the same gap and fix or list them.

## 2. Network profile search must respect frontiers (display)

Devin 4754863284 (`profile-repository.ts` ~144):
`engine/account/profile-search.ts` ~647-670 uses
`loadCachedProfileRowsByPubkey`, which reads only display rows. After
pruning it can suggest a relay result's older name even though opening that
profile rejects the same event. Make the search's comparison frontier-aware
(reuse `readStoredProfiles` or `bulkGetCachedProfileRows`), so a relay
result older than the frontier is not suggested, or is shown only as what
the profile page would show. Pick the smaller change and say why. Add a
test that fails before.

## Report

Per item: the reachability trace (item 1), the change, the diff stat,
tests with fail-before output, check tails (`REPO=/home/exedev/cc-ki30
~/core-commerce-tools/gate.sh fast`, `bun run typecheck:tests`,
`bun run template:check`, `bun run conduit:check`, eslint/prettier on
touched files), a one-line reply per Devin comment (ids above), and the
known-issues lines to add.
