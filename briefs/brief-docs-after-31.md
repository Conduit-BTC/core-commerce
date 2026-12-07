# Docs update after batches 27–31 and the owner's 2026-12-02 decisions

Work in `/home/exedev/cc-docs3` (branch `docs-after-batch-31`, from main at
dd795d6a, which has #73–#82 merged; `bun install` done). Edit only these
docs: `docs/architecture/known-issues.md`, `docs/architecture/decisions-log.md`,
`docs/architecture/money-path-findings.md`, and `README.md` only if it states
something these merges made wrong. Rules: never commit, push, stash, reset or
switch branches; never touch the index; no servers or relays; no agents; no
GitHub posts (reading with `gh pr view N` / `gh api` is fine). Match the
files' existing style: plain words, short sentences, the existing table
columns ("Logged in" / "Fixed in").

## Sources
- Commits on main since #73 merged: `git log --oneline 1d69df03..origin/main`
  (batches 27–31 = #74, #75, #82 carrying #76–#78; pins #79, #81). Their
  commit messages and PR bodies (`gh pr view 74 75 76 77 78 --json body`)
  say what each closes and what was "logged".
- The morning briefing (written before those merges, so check every claim
  against the code/commits):
  `/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/morning-briefing.md`.
  Part 2 lists the Open items expected after the merges; Part 1 the 16
  decisions.
- The follow-ups and the owner's decisions to record:
  `/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/docs-followups.md`.

## What to change

1. **known-issues.md summary tables (dated 2026-12-02):**
   - Move every Open row and Decision row that batches 27–31 (and their
     Devin fix-ups) closed into Completed, with the batch/PR in "Fixed in".
     Batch 28's cart rejoin was REVERTED (bc95d6de): "Cart storage failure
     keeps the tab in memory until reload" stays Open, now with Devin's six
     findings as design notes (edits after recovery target stale ids; a
     recovered memory-cart order leaves bought items to merge back; a tab
     whose first read failed drops new units of a product already stored; a
     replayed cleanup subtracts twice; stale listing snapshot after
     add/remove; a first-run tab can never rejoin).
   - Close, under the owner's 2026-12-01 ruling: the `example.com` item,
     the old dev checkpoints item, and the Orders hang item (find the rows).
   - Bun audit: the `cross-spawn` (#79) and `minimatch` GHSA-cf2h-pxjq-68xw
     (#81, pinned 11.0.9) items are fixed.
   - Apply the 16 decisions from docs-followups.md: decisions answered
     "keep / no work" (D2, D6, D7, D14) move to Completed as "decided: keep"
     with the date; decisions with work (D1, D3, D4, D5, D8, D9, D10, D11,
     D12, D15, D16) become Open rows marked as decided, with the chosen
     option in plain words; D13 becomes an Open watch item ("leave until a
     seller hits it, then a discard button"). The #77 export question:
     Completed, decided (a). The Decisions table should end empty unless
     batches 27–31 logged new decisions (the sign-in "refused authority
     claim still retires the pairing" and "closed orders hide a pending
     signed quantity / should closed orders offer stock retries" were
     logged for a decision: keep them as Decisions rows).
   - Add the logged follow-ups as Open rows: inbox lookup for sellers with
     no inbox list (second lookup outside the 9 s cap; worst case about
     9 s + 60 s, by design); remaining sign-in storage edge cases (old
     revocation markers never removed; the removal journal); message box and
     order buttons not greyed out while the other runs; two remaining full
     scans of write intents (`listingJobId`, `stockCheckpointId`); dropping
     the three old tables at the next database version; timing-flaky tests
     `merchant-saved-invoice-query` and `private-inbox-pending-list`; the two
     batch-30 second fix-up items (unscoped local profile scan reads only
     `profiles`; the seller's own invoice issuance/profile edit refuse until
     a fresh read after a version-1 tab rewrote the row older — fails safe).
     Skip any the briefing or code shows are already covered.
   - Recount and fix the totals line (Open / Decisions / Completed).
   - Add a short "## After batches 27–31 (2026-12-02)" detail section if the
     rows need detail bullets, in the style of "## After the merge
     (2026-12-01)".
2. **decisions-log.md:** add the 2026-12-02 entries: the 16 decisions and
   the #77 export ruling, each with the question in one line, the option
   chosen, and the reason in one line (from the briefing). Same format as
   the 2026-12-01 entries.
3. **money-path-findings.md:** add the batch-30 notes: pruning keeps a
   never-pruned `profileFrontiers` row so a superseded Lightning address is
   rejected at checkout (35e38f55), and a payment retry stops when the
   device knows of a newer merchant profile it can't read (fb39b505); the
   cross-version caveat (a tab still on version-1 code doesn't know
   frontiers and can write an older profile row after a prune; the
   version-2 code then treats it as unheld and stops payment). Update the
   checklist in that file if any of its items changed state with batches
   27–31 or the decisions (D1 and D4 are money-path work now decided).

## Checks
`bun ./node_modules/prettier/bin/prettier.cjs --check` on the edited files
(write-fix them if needed), and `REPO=/home/exedev/cc-docs3
~/core-commerce-tools/gate.sh fast` tail. Verify the totals by counting the
rows.

## Report
Diff stat; per table the rows moved/added/closed with counts; the final
totals and how you counted; anything in the briefing you found wrong
against the code; check tails.
