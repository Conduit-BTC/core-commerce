# Known issues review and summary table (docs only)

Work in `/home/exedev/cc-ki22` (branch `known-issues-22`, the top of the stack,
PR #57). Edit only `docs/architecture/known-issues.md`. You never commit, push,
stash, reset or switch branches; never start dev servers or relays (ports 3000,
3001, 7777 must stay free; tests are fine); never contact public relays; never
spawn agents; never change code, tests, dependencies or `.github/`.

The owner asked: "review the known-issues.md and update the issues that have
been resolved and which ones are open or pending decision? Add a summarized
checkbox table for completed items and open for clarity".

## What to do

1. **Classify every bullet** in `docs/architecture/known-issues.md` that is
   not already marked Fixed / Gone / Done. Four outcomes:
   - **Fixed**: check the code at this head (file:line). If it's fixed, mark
     the bullet "Fixed (checked 2026-11-30)" at its start. Name the batch if
     `git log --oneline main..HEAD` or `git log -S` shows which one; batches
     are `known issues batch N` / `known-issues-N`, and #30 is the inversion.
   - **Gone**: the code was removed; mark it "Gone (checked 2026-11-30)".
   - **Open**: still true; leave the wording, but correct paths that moved
     (`apps/market` → `templates/shop`, `apps/merchant` → `templates/sell`).
   - **Decision for the owner**: needs a product call (already labelled
     "Decision for the owner"); verify it is still undecided and still true.

   Earlier "Fixed"/"Gone" claims: spot-check about 10 at random; report any
   that are wrong, and don't rewrite the others. Items for the owner held in
   "Open, held for the owner" count as decisions.
   Money-path items live in `money-path-findings.md`: don't merge them in,
   but list in your report any bullet here that only points there.

2. **Add a summary at the top**, right after the intro paragraph and before
   "## Status review (2026-11-26)". Call it "## Summary (2026-11-30)".
   - One line saying how to read it, and that the sections below are the
     history with details.
   - **Three tables**, in this order:
     - "Open" (bugs and rough edges still true);
     - "Decisions for the owner";
     - "Completed" (fixed or gone).
   - Columns: `| | Item | Where | Section / batch |`. The first column holds ⬜
     for open and decisions, ✅ for completed. GitHub renders task-list boxes
     only in lists, not tables, so use the emoji.
   - One row per item, a short plain-language name (at most ~12 words).
     "Where" is the main file or screen. The last column names the section
     the details live in, or the batch that fixed it.
   - For decisions, add the recommended option in a few words where the
     bullet gives one (for example "rec.: (a) block while unexpired").
   - Completed can be long. Group its rows under small bold sub-headings by
     batch (inversion, batch 1 … batch 22, earlier) if that keeps it
     readable, or give it one row per batch listing the items, whichever is
     clearer. Keep the whole summary under ~250 lines.
   - Totals line at the top of the summary: N open · N decisions · N completed.
3. **Keep everything else.** Do not delete history bullets. Do not reword
   bullets except to add the Fixed/Gone marker or correct a moved path.
   Plain wording; no marketing words.
4. Run `bunx prettier --check docs/architecture/known-issues.md` (or
   `--write` it) so the commit hook does not reflow it.

## Report

- The totals.
- The bullets you newly marked Fixed or Gone, each with its evidence
  (file:line or commit).
- Spot-check results.
- Bullets you were unsure how to classify, and why.
- The `git diff --stat`.
