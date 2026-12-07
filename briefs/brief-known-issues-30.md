# Batch 30: storage decisions the owner approved (schema version 2, profile cache pruning)

Work in `/home/exedev/cc-ki30` (git worktree, branch `known-issues-30`, cut
from `known-issues-29` at 1c9f1795 = main + batches 27-29; `bun install`
done). You never commit, push, stash, reset or switch branches; never touch
the index (`git add -N` included); never start dev servers or relays (tests
and builds are fine; keep ports 3000, 3001, 7777 free); never contact public
relays; never spawn agents; never post to GitHub; never run `api:update`
(root API stays at 608); never download packages or change dependencies;
never touch `.github/`. Do not edit `docs/architecture/known-issues.md` or
`decisions-log.md` (PR #73): list the lines you would add.

The owner decided on 2026-12-01 (decisions log, on PR #73): "do the first
schema bump (`version(2)`, an index for pending write jobs so
`listPendingIds` stops reading every row; an old open tab asks to reload
once) and prune the profile cache to the newest 5,000". Read the bullets in
`docs/architecture/known-issues.md` (search `version(2)`, `listPendingIds`,
`profile cache`, and the batch 12 notes) and
`packages/core/src/platform-web/storage-dexie/database.ts` (the comment at
~111 says how to add `version(2)`).

## Items

1. **Schema version 2.** Add `this.version(2)` with the index that lets the
   shipping outbox find pending (not finished) jobs without reading every
   row, and change `listPendingIds` (and any other full scan the bullet names
   that the same index fixes) to use it. If existing rows need a new field
   for the index, write an `upgrade()` that fills it, and test the upgrade
   from a version-1 database with rows in each state (pending, finished,
   failed). Everything else in the schema stays exactly as it is.
2. **Old open tabs.** Dexie fires `versionchange` on a tab still on version
   1 when another tab opens version 2, and the new tab is blocked until the
   old one closes. Handle both sides so no data is lost and the user gets
   one clear message: the old tab closes its connection and shows a notice
   asking to reload ("This page was updated in another tab. Reload to keep
   going."), using an existing notice component in both templates; the new
   tab proceeds once the old one closed (or tells the user to close/reload
   other tabs if blocked). Find where the database is opened in both apps
   (`main.tsx`, the db module) and keep it in core where possible, with a
   small hook or callback the templates use. Test the core part (a
   versionchange closes the connection and reports it).
3. **Profile cache pruning.** Keep the newest 5,000 profiles (by the time
   they were last seen/updated, whichever field exists; say which) and
   delete the rest, at a safe moment (after a write that grows the cache
   past a margin, e.g. 5,500, so it does not run on every write), in one
   transaction, never deleting the signed-in account's own profile or
   profiles referenced by open orders if the cache can tell. Make local
   profile search scan the newest rows first. Test: 5,600 rows -> 5,000
   newest kept, own profile kept; search finds a recent profile that used to
   be skipped.

Keep every guard; storage durability tests must pass unchanged.

## Checks (in `/home/exedev/cc-ki30`)

```
REPO=/home/exedev/cc-ki30 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 299; api 608.

## Report

Per item: what changed (files, line counts), the index and upgrade, what
the user sees in an old tab, tests and fail-before. The known-issues lines
you would add. Check tails. Anything unsure.
