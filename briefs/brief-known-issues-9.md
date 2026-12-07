# Known issues, batch 9: storage and inbox robustness

Work in `/home/exedev/cc-ki9` (git worktree, branch `known-issues-9`, cut from
`known-issues-8` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-8 are in; `bun install`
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

1. **`fetchMerchantShippingSettings` can report a stored event as retained
   after the row was deleted between its two reads**
   (`merchant-shipping-settings.ts` ~262-272): read once (or in one
   transaction) so the answer matches what is stored.
2. **Saving a follow list as "best effort" fails when the first read fails,**
   because the read sits before the try block (`follows.ts` ~377-385): move
   it inside so best effort means best effort, without hiding a write
   failure the caller must see.
3. **An account-network row that fails normalisation throws inside the live
   subscription;** `onError` is not called, so it becomes an unhandled
   rejection (`account-network-local-state.ts` ~301-306): route it to
   `onError`.
4. **A stage with no publish targets throws a plain Error** instead of the
   typed `no_publish_targets` error (`owner-relay-list-evidence-store.ts`
   ~568): throw the typed error callers already handle.
5. **A complete recent inbox window on a relay with no stored range writes
   no range row,** so that relay is missing from history ranges (storage step
   section; inbox history ranges): write the range for a complete window.

## Checks (in `/home/exedev/cc-ki9`)

```
REPO=/home/exedev/cc-ki9 /home/exedev/core-commerce-tools/gate.sh fast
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
