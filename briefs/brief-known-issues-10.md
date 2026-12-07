# Known issues, batch 10: delivery records and evidence

Work in `/home/exedev/cc-ki10` (git worktree, branch `known-issues-10`, cut from
`known-issues-9` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-9 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never spawn agents; never run
`api:update` (list root names you add or remove and why; I decide); never
download packages or change dependencies. `docs/architecture/` is mine: read
`known-issues.md` ("Status review (2026-11-26)" at the top, and the storage
step section) but do not edit it.

Keep every guard; change no rule about what counts as paid, accepted,
shipped or what stock does. A test per fix with fail-before evidence
(reverse, run, see it fail, restore). If an item needs a product decision,
describe the options instead of guessing. Stop at a clean point if an item is
much bigger than expected.

## Items (in this order)

1. **A listing job becomes delivered once one relay has every event,** and
   its other pending relay pairs drop out of the pending list
   (`product-listing-delivery.ts` ~327): keep the job's other pairs pending
   (and retried) until each settles, while still showing the listing as
   live once one relay has it if the screens rely on that.
2. **`recordPrivateDelivery` saves the publisher's delivery object
   unfiltered** (`private-message-delivery.ts` ~160), so a relay outside the
   plan stays in the saved successful relays: filter to the planned relays.
3. **The inbox cut-over readback rethrows on a stored row that can't be
   verified, while the batch merge and the relay-list reconcile treat such a
   row as absent and overwrite it**: make them follow one rule (pick the
   safer one, say why).
4. **The account-network mutation repository reads its three tables before
   the transaction** and only rejects changed signed events, while the owner
   and inbox repositories reject any change to the row
   (`account-network-mutation-repository.ts` ~100): read inside the
   transaction and apply the same any-change rule.
5. **A saved paid confirmation asked for again with another delivery mode
   throws "Saved paid confirmation binding changed"** (`merchant-order-publish.ts`
   ~195-238; delivery is checked on read but is not part of the intent
   hash). This is next to the money path: never change what counts as paid
   or allow a second paid confirmation with different content. Decide from
   the code whether a different delivery mode for the same paid confirmation
   is legitimate (then accept it without re-signing different content) or
   not (then give an accurate error); if it needs a product decision,
   describe the options.
6. **Inbox redistribution throws a plain Error** "Inbox redistribution
   requires secure publish targets" (`inbox-declaration-evidence.ts` ~1429):
   use the typed error callers handle, as batch 9 did for the relay list.

## Checks (in `/home/exedev/cc-ki10`)

```
REPO=/home/exedev/cc-ki10 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 608 unless you list changes.

## Report

Per item: cause (file:line), change (files, line counts), what the user now
sees (if anything), test + fail-before; root API changes; check tails;
anything unsure; the next 5 open entries you would fix after these.
