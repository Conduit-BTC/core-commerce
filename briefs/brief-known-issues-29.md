# Batch 29: restructure leftovers, seller orders, payment evidence, sign-in

Work in `/home/exedev/cc-ki29` (git worktree, branch `known-issues-29`, cut
from `known-issues-28` at c956b462 = main + batches 27 and 28, PRs #74 and
#75; `bun install` done). You never commit, push, stash, reset or switch
branches; never start dev servers or relays (tests and builds are fine;
keep ports 3000, 3001, 7777 free); never contact public relays; never spawn
agents; never post to GitHub; never run `api:update` (root API stays at
608); never download packages or change dependencies; never touch
`.github/`. Do not edit `docs/architecture/known-issues.md` or
`decisions-log.md` (PR #73 changes them): list the lines you would add in
the report. `templates/*/AGENTS.md` you may edit if a rule changes. Don't
use `git add -N` or touch the index.

Keep every guard. Change no rule about what counts as paid, accepted or
shipped, or what stock does, unless an item says so. A test per behaviour
fix with fail-before evidence (reverse, run, see it fail, restore; a cap or
timer: use a large finite value, not Infinity). "Pinned" scenario cases
change only when the item is exactly that behaviour; say so. Read each
item's bullet in `docs/architecture/known-issues.md` first (find it by the
row name) and confirm it is still true. Stop at a clean point past ~1,500
changed lines and report what is left.

## Items

1. **Mock mode ignores a pasted BOLT11 and sends a fake invoice**
   (`engine/merchant/merchant-invoice.ts` ~252): in mock mode, an invoice the
   seller pasted (source `manual`) is sent as pasted (validated as today);
   only generated sources use the mock invoice. Test.
2. **Order paid from the buyer's proof with no record: no evidence line**
   (`engine/shop/order-tracking/view-model.ts` ~315): show an evidence line
   that says what the paid state rests on (the buyer's own proof, matched to
   the invoice), in the same style as the other evidence lines. No change to
   whether it counts as paid. Test.
3. **Explicit merchant confirmation looks like an older paid message**
   (`protocol/orders/order-status.ts` ~367): distinguish a paid status with
   `evidence: merchant_confirmation` from an older paid message without
   evidence, in the wording the bullet asks for, on both the buyer and
   seller screens where it shows. Test.
4. **Sign-in session storage edge cases (no read-back, key order)**
   (`writeAuthSession` and related): read back after writing and fail
   clearly if the write did not stick; make the storage key order the bullet
   describes deterministic. Test each edge case.
5. **Messages and manual stock updates run outside the order lock**
   (seller orders screen section): run them under the same per-order lock
   the other order actions use (batch 25's `runExclusiveOrderActionOn` /
   `scope.lock`), so a message or a manual stock update cannot interleave
   with accept/confirm/cancel on the same order. Test the interleaving.
6. **Pending stock line hidden, two locks for one job (T8)**: show the
   pending stock line the bullet describes and use one lock for the job;
   update T8 only if it pins exactly this; test.

## Checks (in `/home/exedev/cc-ki29`)

```
REPO=/home/exedev/cc-ki29 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 299; api 608.

## Report

Per item: still true? cause (file:line), change (files, line counts), what
the user sees, test and fail-before, pinned cases changed. The known-issues
lines you would add. Check tails. Anything unsure or left.
