# known-issues.md: check every open item and decision against main (docs only)

Work in `/home/exedev/cc-docs2` (git worktree, branch `docs-after-batch-26`,
the branch of PR #73, on top of `main` at e981bb01 plus one docs commit,
947ceed4). Edit only `docs/architecture/known-issues.md`. You never commit,
push, stash, reset or switch branches; never start dev servers or relays;
never contact public relays; never spawn agents; never post to GitHub; never
change code, tests, dependencies or `.github/`. Running tests to confirm a
behaviour is fine.

`main` holds everything: the template inversion and batches 1-25 (#68,
merge commit 591c43ba), the dependency PR #71, batch 26 (#72, commit
cd3ac466), README (#69), docs (#70), SECURITY_MODEL.md (#58). Use
`git log --oneline 591c43ba^1..origin/main`, `git log -S`, and the code.

The owner said: "I feel like a lot of the 66 open items in known-issues are
already resolved? There are a lot of references to batch 23."

## 1. Check every row

In "## Summary (2026-12-01)", for **every** row of "### Open" (66) and
"### Decisions for the owner" (23): find the bullet the row comes from (the
last column names its section), read the code on this branch, and decide:

- **Fixed**: the behaviour changed. Move the row to "### Completed" (a
  new group row "Rechecked 2026-12-01" listing the items, or add it to the
  batch row that fixed it if you can name it), and mark its bullet "Fixed
  (checked 2026-12-01, <batch or commit>)" at the start. Cite file:line.
- **Gone**: the code was removed. Same, with "Gone (checked 2026-12-01)".
- **Still open**: leave it; correct a path that moved.
- **Decision already taken**: if `docs/architecture/decisions-log.md` or a
  later bullet records the owner's choice, move it out of Decisions (to
  Completed if the choice was carried out, or to Open if it still needs
  doing) and say where it was decided.
- **Duplicate**: two rows for one problem: keep one, note the other.

Be strict: "fixed" needs evidence in the code (or a test) on this branch,
not a commit message. If only part is fixed, keep it open and narrow the
row's wording to what is left.

## 2. Make the table readable

- Rename the last column: "Logged in" in Open and Decisions, "Fixed in" in
  Completed. Keep its values (they name the section the details live in).
- Change the how-to-read line to say the last column is where the item was
  logged (Open/Decisions) or fixed (Completed), and that the Open and
  Decisions rows were all rechecked against `main` on 2026-12-01.
- Fix the totals line.

Keep every history bullet; only add markers or correct moved paths. Plain
wording. Run `bunx prettier --write docs/architecture/known-issues.md`.

## Report

- Totals before and after.
- Every row you moved: name, outcome, evidence (file:line, batch/commit).
- The rows still open, grouped by area, one line each (so the owner sees
  what is really left).
- Decisions still waiting, one line each with the recommended option.
- Anything unsure, and `git diff --stat`.
