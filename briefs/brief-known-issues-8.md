# Known issues, batch 8: storage correctness

Work in `/home/exedev/cc-ki8` (git worktree, branch `known-issues-8`, cut from
`known-issues-7` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-7 are in; `bun install`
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

1. **The shipping tombstone write compares stored and re-verified rows as
   JSON text** (`product-tombstone-repository.ts` ~31): a row whose
   properties are stored in another order makes every later write for that
   id fail with "changed during read". Compare by value (the fields that
   matter), not by serialised text.
2. **The current-revision check exists only in Dexie's `claimReplayAttempt`**
   (`product-listing-delivery.ts` ~609): an injected repository without it
   publishes with no revision check. Move the check where every repository
   path goes through it (engine side), keeping Dexie's as well if it is the
   atomic one.
3. **Loading cached products or tombstones with an empty author list returns
   every row** (`product-cache.ts` ~309-313, ~603-607): an empty list must
   return nothing. Check every caller still gets what it expects.
4. **`storeCachedProducts` notifies revision observers before the write
   commits** (`product-repository.ts` ~85-88): notify after commit.
5. **The order relay repository writes the row back even when nothing
   changed** (`order-relay-delivery-repository.ts` ~15-21), and
   `beginOrderRelayDeliveryAttempt` says "could not acquire its staged relay
   plan" when the real cause is a session change: skip unchanged writes and
   give the session-change case its own accurate error.

## Checks (in `/home/exedev/cc-ki8`)

```
REPO=/home/exedev/cc-ki8 /home/exedev/core-commerce-tools/gate.sh fast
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
