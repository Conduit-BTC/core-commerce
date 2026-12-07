# Known issues batch 23: Devin review findings across the stack

Work in `/home/exedev/cc-ki23` (git worktree, branch `known-issues-23`, cut from
`known-issues-22` at 1202e541, the top of the stack; `bun install` done).
You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine; keep ports 3000, 3001 and 7777
free); never contact public relays; never spawn agents; never post to GitHub;
never run `api:update` (the root API stays at 608; if a fix seems to need a
root name, find another way or stop and report); never download packages or
change dependencies; never touch `.github/` (CI comments go in the report).
`docs/architecture/known-issues.md` and `templates/*/AGENTS.md`: you may edit
them when an item says so.

## Input

Devin reviewed every PR in the stack (#30 inversion, #31, #33-#53 = batches
1-21, #56 org move, #57 batch 22) and the two Dependabot PRs (#54, #55). The
comments are saved in
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/devin/`:
- `index.tsv`: PR, kind (bug / analysis), title, path:line, comment id,
  in_reply_to;
- `prN-review.jsonl`: full bodies, one JSON object per line. Each body cites
  code at the PR's commit; the code may have moved or changed since.

Read every body, all 71: 13 bugs and 57 analysis notes; one is a "Resolved"
follow-up on #57.

## Rules

Keep every guard. Change no rule about what counts as paid, accepted, shipped
or what stock does unless a finding shows the current rule is broken (say so
clearly). A test per behaviour fix with fail-before evidence (reverse, run,
see it fail, restore). "Pinned" means a case in a `*.scenario.test.ts`
asserts today's behaviour: change a pinned case only when the finding is
exactly that behaviour, and say so. If a finding needs a product decision,
describe the options instead of guessing. Stop at a clean point if this grows
much past ~1,500 changed lines and report what is left.

## What to do

1. **Classify each comment against this head**, one outcome each:
   - **fixed here**: still true, you fixed it (with a test);
   - **already fixed**: a later batch fixed it (cite file:line or commit);
   - **not a bug**: the code is right; say why in one or two sentences a
     reviewer can check;
   - **decision**: needs the owner (options);
   - **logged**: real but out of scope here; add a bullet to
     `known-issues.md` (the right section, plus a row in the Open table of
     "## Summary (2026-11-30)" and its totals line);
   - **docs fixed**: docs/AGENTS.md wording corrected.
2. **Fix all 13 bugs that are still true**, money, cart and inbox paths
   first: cart repository (#35, #36, #49), wallet balance (#34),
   acceptance of a deleted product (#43), zap receipt deadline (#45),
   cached recovery duplicates (#46), the inbox setup silent relay (#50,
   #52), invalid ciphertext retried (#57), and the generated-apps build (#30;
   this one may be a docs/script answer, since Conduit's apps are generated
   on demand; do not add CI).
3. **Analysis notes**: fix the ones that are real, small and safe, such as
   wrong docs, conflicting AGENTS.md rules, a missing test, or a small
   correctness gap. Classify the rest.
4. Update `known-issues.md`:
   - add a "Fixed (known-issues-23)" bullet in the status review listing
     what you fixed;
   - add new Open or Decision rows for what you logged;
   - add a batch 23 row to the Completed table;
   - fix the totals line.

## Checks (in `/home/exedev/cc-ki23`)

```
REPO=/home/exedev/cc-ki23 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 300; api 608.

## Report

- A table with one row per comment:
  `PR | comment id | title | outcome | evidence (file:line, test name) | one-line reply text for the GitHub thread`.
  The reply text is what I will post on the thread: plain, specific, no
  thanks or filler. For example "Fixed in known-issues-23: <what changed>;
  test <name>." or "Not a bug: <reason>."
- Then, per fix: cause, change (files and line counts), test and
  fail-before, pinned cases changed.
- Root API (must be unchanged), the check output tails, and anything you are
  unsure about.
