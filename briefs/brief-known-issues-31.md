# Batch 31: move the shopper-trust pure helpers to protocol (pure refactor)

Work in `/home/exedev/cc-ki31` (git worktree, branch `known-issues-31`, cut
from `known-issues-30` at b13d9f3f = main + batches 27-30; `bun install`
done). You never commit, push, stash, reset or switch branches; never touch
the index (`git add -N` included); never start dev servers or relays;
never contact public relays; never spawn agents; never post to GitHub;
never run `api:update` (root API stays at 608); never download packages or
change dependencies; never touch `.github/`. Do not edit
`docs/architecture/known-issues.md` (PR #73): list the lines you would add.

Item (known-issues row "About 600 lines of pure helpers inside shopper
trust", section "From the core split"): `packages/core/src/engine/merchant/
shopper-trust.ts` (1,788 lines) holds about 600 lines of pure helpers.
Batch 27 mapped the move:

- Move to `packages/core/src/protocol/identity/` (one or more files, each
  under 500 lines, named by what they hold): `snapshotId`,
  `interleaveRelayGroups`, the coverage helpers (give `coverageFromRead` a
  structural read-result type so protocol imports nothing from engine or
  platform-web), `toSignedEventCandidate`/`dedupe`,
  `compareEventsNewestFirst`, the signal/prefer/evidence/row converters,
  `latestEventsByAuthor`, `isValidEventCoordinate`, `parseZapCandidate`,
  `reportType`/`reportWasDeleted`, `cachedSnapshotNeedsShortRetry`, and their
  constants (lines ~141-820 and ~1190-1210).
- Keep in engine: `safeRead`, the abort helpers, `countZaps`, relay
  planning, cache I/O and `getShopperTrustEvidence`.

Rules: a pure move. No behaviour change; existing tests pass unchanged
(update import paths only). Moved code keeps its names unless one clashes
with an existing protocol name (then rename the moved one and say so).
Anything in the list that turns out to need I/O, time or randomness stays in
engine (say which). Root and `internal.ts` exports keep pointing at the same
names (re-export from the new home if needed); the root API snapshot must be
unchanged. Boundaries must not go up (should go down or stay). If a helper
already has a near-copy in protocol, merge only if identical, otherwise
leave it and list it.

## Checks (in `/home/exedev/cc-ki31`)

```
REPO=/home/exedev/cc-ki31 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

## Report

What moved where (file, line counts), what stayed and why, shopper-trust.ts
before/after line count, boundaries before/after, api unchanged, the
known-issues line you would add, check tails, anything unsure.
