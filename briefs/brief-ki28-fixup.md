# Batch 28 fix-up after Devin's review (PR #75)

Work in `/home/exedev/cc-ki28` (branch `known-issues-28`, head c956b462,
committed; `bun install` done). Same rules as the batch: never commit, push,
stash, reset or switch branches; never touch the index; no dev servers or
relays (keep ports 3000/3001/7777 free); no public relays; no agents; no
GitHub posts; no `api:update` (608); no dependency changes; no `.github/`;
don't edit known-issues.md or decisions-log.md.

## 1. Take the cart rejoin out of this batch (item 7)

Devin found four serious bugs in the "move back to the stored cart after a
storage failure" change: edits after recovery use stale in-memory ids and
can remove an item another tab saved; a recovered memory-cart order leaves
bought memory-only items to be merged back; a tab whose first storage read
failed drops newly added units of a product the stored cart already has; a
replayed cleanup subtracts from the merge baseline twice; plus a stale
listing snapshot after add/remove, and a first-run tab that can never
rejoin. The behaviour before this batch ("the tab stays in memory until
reload") was safe. Revert item 7 completely:

- remove `rejoinStoredCart`, `mergeMemoryCart`, the focus/visibility
  triggers, the rejoin calls in `mutateCartWithFactory` /
  `installCheckoutIntentPurchase`, and `tests/cart-storage-rejoin.test.ts`;
- restore the four existing test cases this batch changed for item 7
  (`cart-purchase-after-storage-failure.test.ts` x2,
  `cart-known-issues-23.test.ts` "finishing another tab's purchase…",
  `order-recovery-cart-batches.test.ts` "Continue payment after the
  cleanup…") to exactly their content at the batch's base (`git show
  202dff8e:<path>`);
- keep everything else in the batch (items 1-6 and 8) unchanged. Verify with
  `git diff 202dff8e -- <cart files>` that the cart repository and
  cart-repository-rules are back to the base except for anything items 1-6
  or 8 needed (say if any).

## 2. Cap the inbox preflight at the lookup's own bound

Devin: `waitForSellerInbox` (`engine/shop/checkout-session/relay-time-limit.ts`
~60) gets its own 60-second budget before publishing starts; the resolver's
relay deadlines do not cover its preceding storage reads. The owner's ruling
is a 9-second limit. Cap the preflight wait at 9 s (a named constant, shared
with batch 28's order-first profile read cap if it is the same value), so
send never waits more than the 9 s for the lookup before going on. Test with
a lookup that never answers: the send proceeds after the cap (use a large
finite value for fail-before, not Infinity).

## 3. Reply text

For each of Devin's eight comments on #75, give a one-line reply (what was
done, or why not). The comment ids and topics:
- 4752766853 cart edits target obsolete ids (reverted)
- 4752767166 recovered orders leave purchased items behind (reverted)
- 4752767478 storage recovery drops new cart units (reverted)
- 4752767753 repeated order cleanup reverses cart edits (reverted)
- 4752768023 cart recovery discards updated listing details (reverted)
- 4752768309 first-run cart cannot rejoin storage (reverted)
- 4752768553 inbox preflight adds a timeout budget (item 2)
- 4752768813 follow-list retry policy lives in the template (not changed
  here: say why or move it to core if it fits without a root export)

## Checks

gate fast, typecheck:tests, template:check, conduit:check, eslint/prettier
on touched files. Report: what changed, the diff stat, test results, the
eight reply lines, and the known-issues lines to add (the cart item stays
Open with Devin's six findings as its design notes).
