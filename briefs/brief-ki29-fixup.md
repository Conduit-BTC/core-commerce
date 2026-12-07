# Batch 29 fix-up after Devin's review (PR #76)

Work in `/home/exedev/cc-ki29` (branch `known-issues-29`, head 48daf9ab =
batch 29 plus a merge of the batch 28 fix-up, committed; `bun install`
done). Same rules as the batch: never commit, push, stash, reset or switch
branches; never touch the index; no dev servers or relays (keep ports
3000/3001/7777 free); no public relays; no agents; no GitHub posts; no
`api:update` (608); no dependency changes; no `.github/`; don't edit
known-issues.md or decisions-log.md. Fail-before evidence for each fix
(large finite values for timers, not Infinity).

## 1. A dropped metadata write must not erase a valid remote-signer pairing (red)

Devin (comment 4753330982, `platform-web/storage/auth-session-store.ts`
~224): batch 29 made `writeAuthSession` read back and return false when the
browser drops the write. On page load, `AuthContext` claims a new authority
revision and saves refreshed metadata for the verified remote signer; if
the revision write sticks but the metadata rewrite is dropped,
`persistRemoteSignerSession` returns false, the caller turns that into a
storage invariant error, the restore failure handler treats it as an
invalid session, and `retireRemoteSignerCredentials` deletes the old
pairing key. The user must pair again even after storage recovers.

Fix as Devin recommends: keep the read-back and fail the current restore,
but distinguish "metadata could not be saved" from invalid credentials or
an identity mismatch in the restore handler; on a save failure keep the
verified pairing (do not retire credentials, do not install signer
authority), show the existing "could not save the … signer session"
message, and let a later attempt use the same pairing. Test: a restore
where only the auth metadata write is dropped keeps the pairing key and
fails the restore; a restore with invalid credentials still retires it
(unchanged). Check the local-key restore path for the same mistake.

## 2. Mock invoice guide omits regtest (doc)

Devin (4753331599, `templates/sell/AGENTS.md` ~90): in mock mode a pasted
invoice must also be a regtest invoice (network validation); say so in the
paragraph batch 29 added.

## 3. Closed orders hide signed quantities (info)

Devin (4753331365, `protocol/orders/merchant-order-view.ts` ~362): when an
order closes with a stock delivery pending, `shouldShowOrderStockAdjustment`
hides the signed quantity change unless the saved decision is unpublished,
while the delivery notice still offers retries. If showing the signed line
for a closed order with a pending delivery is a small, clear change in line
with batch 29's item 6, make it with a test; otherwise leave it and give the
reason.

## Report

What changed, diff stat, test results with fail-before, check tails (gate
fast, typecheck:tests, template:check, conduit:check, eslint/prettier), a
one-line reply for each of the three comments (ids above), and the
known-issues lines to add.
