# Resolve the merge of `restructure` into `remove-dead-code`

Work ONLY in the worktree `/home/exedev/cc-dead` (branch `remove-dead-code`).
A merge of `origin/restructure` (head `08f2c13c`) is in progress there with
10 conflicted files (`git diff --name-only --diff-filter=U`). You never
commit, abort the merge, push, stash, reset or switch branches; never start
dev servers or relays; never spawn agents; never run `api:update`; never
download packages. Do not touch the main checkout
(`/home/exedev/github/conduit/core-commerce-analysis/core-commerce`).

## The two sides

- `HEAD` (remove-dead-code, commits `3fc860ef`, `a30f1cb4`): deletes code
  nothing live uses and drops `export` from names used only in their file.
  Brief: `/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/brief-dead-code.md`.
- `origin/restructure` brings `b4b5857f` (store identity moves into config,
  visible Conduit text replaced; see that commit message and
  `docs/architecture/decisions-log.md` last rows) plus earlier fixes.

## Rules

1. A declaration the dead-code side deleted stays deleted, **unless** the
   restructure side now gives it a live (non-test) caller. Check with grep.
2. Wording, config plumbing and behaviour changes from restructure apply to
   every piece of code that survives.
3. Code that restructure added only to serve something now deleted is dead:
   delete it too (example: `validateAnonZapRequestDraft` was deleted;
   `getAnonZapClientTags` in `engine/runtime/nip89-app-identity.ts` served
   only it, check and delete if so). Tests that only test deleted code go
   with it: adjust `tests/store-identity.test.ts` and others; list every
   test you remove and why.
4. `export` removals from the dead-code side stay, unless restructure added
   an outside user (then keep the export).
5. After the 10 files, look for silent breakage the merge produced without
   a conflict: run the checks below and fix what fails (missing names in
   `packages/core/src/internal.ts`, imports of deleted files, unused new
   code), following rules 1–4.
6. No behaviour change beyond what the two sides already do.

## Checks (from /home/exedev/cc-dead)

```
REPO=/home/exedev/cc-dead /home/exedev/core-commerce-tools/gate.sh fast
bun run template:check
```

Green; api 605 unchanged; boundaries not above 318. Then `git add` the
resolved files (staging only; no commit).

## Report

Per conflicted file: what each side did, how you resolved it. Other fixes
after the merge. Tests removed or changed and why. Gate and template:check
tails. Anything unsure, especially in anon-zap, private-message (order
notifications) and nwc.
