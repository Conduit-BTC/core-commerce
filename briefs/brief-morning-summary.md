# Draft the owner's morning briefing (read-only research, one output file)

Read, don't change, the repository. Write one file:
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/morning-briefing.md`.
Never commit, push, post, start servers or contact relays; never spawn
agents. You may read any file and run `git log/show/diff`, `grep`, tests.

Sources:
- `/home/exedev/cc-docs2/docs/architecture/known-issues.md` (PR #73 branch:
  the rechecked summary with "### Decisions for the owner" (20 rows) and
  "### Open" (65 rows), plus the detail bullets each row's last column points
  to) and `/home/exedev/cc-docs2/docs/architecture/decisions-log.md`.
- The open PRs, stacked: #74 batch 27 (`/home/exedev/cc-ki27`), #75 batch 28
  (`cc-ki28`), #76 batch 29 (`cc-ki29`), #77 batch 30 (`cc-ki30`), #78 batch
  31 (`cc-ki31`); `git log --oneline origin/main..known-issues-31` in any of
  them lists the commits. Use the commit messages to see which Open rows and
  Decisions those batches close. Note: batch 28's cart rejoin (item 7) was
  REVERTED in commit bc95d6de, so "Cart storage failure keeps the tab in
  memory until reload" stays OPEN. Batch 27 closes the "Display copies"
  decision; batch 30 closes the schema bump, profile cache pruning and
  `listPendingIds` decisions.

The owner is not a programmer in this codebase; write for them: plain words,
no file paths in the main text (a short "where" in brackets is fine), short
sentences.

## Part 1: Decisions still waiting (the ~16 left after #74-#78 merge)

For each: a one-line title; 2-3 sentences on what it is and why it matters
to shoppers or sellers; the options (lettered), each with its effect; the
recommendation (from the bullet if it gives one, otherwise yours, marked
"my suggestion") and why; and how big the work is (small / medium / large).
Group them: money and orders first, then shop/seller experience, then
developer/infrastructure. Flag any that look moot or already answered by a
later decision, with the evidence.

## Part 2: Open issues once #74-#78 merge

Starting from the 65 Open rows, drop the ones batches 27-31 close (and add
the follow-ups those batches logged: their commit messages and PR bodies say
"logged"; the PR bodies are on GitHub via `gh pr view <n>` which is
read-only and allowed). Group by area (payments and wallets; checkout and
cart; seller orders and invoices; listings and delivery; accounts, sign-in,
messages; code structure; build and tests). One line each, plain words, and
mark each: [fix: small/medium], [needs a run], [needs a decision], or
[minor/cosmetic]. End with totals.

## Part 3 (short): what changed overnight

Five bullets max: the PRs #74-#78 and what each closes, the Devin review
fixes, and the cart change that was reverted.

Keep the whole file under ~350 lines.
