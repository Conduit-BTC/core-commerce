# Known issues, batch 12: idle work and scale

Work in `/home/exedev/cc-ki12` (git worktree, branch `known-issues-12`, cut from
`known-issues-11` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-11 are in; `bun install`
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

1. **A deletion job whose relays are no longer allowed stays due every
   pass,** and each pass writes a lease claim and a release
   (`product-deletion-delivery.ts`): same shape as batch 11's listing fix
   (`isOpenRelayPair`, the due check filtering by
   `filterEligibleAccountRelayTargets`). A job with no allowed relay must not
   be due and must not take a lease; allowing a relay again makes it due.
2. **The shipping outbox snapshot reads each frontier row twice and scans the
   whole write-intents table, and `listPendingIds` loads finished jobs too**
   (`product-shipping-outbox-repository.ts` ~81-89): read each row once and
   query only what is needed (use an index if one exists; adding a Dexie
   index needs a schema version bump: only do it if the schema code shows
   that is routine, else report). Both grow with use.
3. **Local profile search scans only the first 5,000 cached profiles in
   pubkey order, and the cache is never pruned,** so later profiles are
   silently skipped (`engine/account/profile-search.ts` ~69,
   `profile-repository.ts` ~20): make search cover every cached profile
   without loading them all into memory at once (stream/iterate in pages, or
   filter in the query), keeping results and ordering the same for small
   caches.
4. **Product tombstone reads load and verify shipping tombstone rows before
   discarding them** (`product-cache.ts` ~568-583), and the seller lookup in
   profile search loads whole product rows only to collect pubkeys
   (`product-repository.ts` ~10-14): filter before verifying, and read only
   the needed field or key.

## Checks
(in `/home/exedev/cc-ki12`)

```
REPO=/home/exedev/cc-ki12 /home/exedev/core-commerce-tools/gate.sh fast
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
