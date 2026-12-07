# Docs: money-path findings checklist and known-issues refresh (docs only)

Work in `/home/exedev/cc-docs` (git worktree, branch `docs-checklists`, cut
from `main` at 4da9ec1b; `bun install` done). Edit only
`docs/architecture/money-path-findings.md` and
`docs/architecture/known-issues.md`. You never commit, push, stash, reset or
switch branches; never start dev servers or relays; never contact public
relays; never spawn agents; never post to GitHub; never change code, tests,
dependencies or `.github/`. Tests are fine if you need them to confirm a
behaviour.

Background: `main` now holds the template inversion and 25 batches of
fixes, merged on 2026-12-01 as #68 (merge commit `591c43ba`), plus three
Dependabot updates. The code moved: `packages/core/src/legacy/` is gone;
`apps/market` is `templates/shop`, `apps/merchant` is `templates/sell`;
core is split into `protocol/`, `engine/`, `platform-web/`, `wallets/`,
`react/`. Use `git log --oneline 591c43ba^1..591c43ba^2` (the batches are
"known issues batch N" / "known-issues-N") and `git log -S` to find which
batch changed something.

The owner asked: "update known-issues.md and money-path-findings.md; the
money-path-findings doc does not have a checklist, please update with one".

## 1. `money-path-findings.md`: classify and add a checklist

The doc dates from 2026-11-22 (paths under `packages/core/src/legacy/`, line
numbers at `32723376`). For **every finding** (each bullet and each `###`
item; about 44), check the code on `main` and pick one:

- **Fixed**: the behaviour changed. Cite file:line on main and the batch or
  commit. Mark the bullet "Fixed (checked 2026-12-01, batch N)" at its start.
- **Gone**: the code was removed. "Gone (checked 2026-12-01)".
- **Open**: still true. Leave the wording; correct the path to where the code
  lives now (add "now `path:line`").
- **Decision for the owner**: needs a product call. Say so, with the options
  if the bullet gives them, and check `known-issues.md` "Decisions for the
  owner" for an existing row (link it, don't duplicate).
- **Accepted / by design**: only if a later decision in
  `docs/architecture/decisions-log.md` or `known-issues.md` accepted it; cite
  it.

Items already marked Fixed in the doc (for example "Most serious — both
fixed", and the batch 24/25 notes under "Merchant acceptance and
inventory"): verify, keep the marker.

Then add at the top, after the intro and before "## Most serious", a
**"## Checklist (2026-12-01)"** in the same style as `known-issues.md`'s
"## Summary (2026-11-30)":

- a totals line: N open · N decisions · N fixed or gone;
- one line saying how to read it (⬜ open or waiting for the owner, ✅ fixed,
  gone or accepted; checked against `main` at the commit above; the sections
  below are the history with details);
- three tables, in order: "Open", "Decisions for the owner", "Done", with
  columns `| | Item | Where (now) | Section / batch |`, ⬜ or ✅ in the first
  column (GitHub renders task-list boxes only in lists, so use the emoji);
  one row per finding, a short plain name (at most ~12 words).

Also refresh the intro paragraph: it says "Only the two items under 'Most
serious' have been changed" and "Paths are under `legacy/`"; say instead
that the checklist holds today's status and that the paths in the sections
are the original ones unless a "now" note gives the current place. Keep
every history bullet; don't delete or reword them beyond the markers and
"now" paths.

## 2. `known-issues.md`: refresh after the merge

- Rename "## Summary (2026-11-30)" to "## Summary (2026-12-01)" and change
  its how-to-read line: checked against `main` after the merge (#68, merge
  commit `591c43ba`) unless a row says otherwise.
- Spot-check about 10 Open rows at random against `main`; anything fixed
  since moves to Completed with its batch. Report what you checked.
- Add Open rows, with bullets in a new section "## After the merge
  (2026-12-01)" at the end:
  - `Bun audit` (Dependency Security workflow) fails on `main`: a new
    advisory, GHSA-ghv9-86vm-4v8m (critical, Windows only: command
    injection when spawning batch files) for `cross-spawn` 7.0.6, pulled in
    by `eslint`; fixed in `cross-spawn` 7.1.0; root `package.json`
    `overrides` is where a pin would go. Not caused by the merge (main had
    7.0.6 before).
  - root `package.json` `overrides` pins `postcss` to 8.5.32, so a
    Dependabot bump of `postcss` in the templates alone does not take
    effect (Dependabot #66); the override and the templates must move
    together.
- If `money-path-findings.md`'s checklist has open money-path items, add one
  line under the Summary's how-to-read line: "Money-path items: N open, see
  `money-path-findings.md` (Checklist)". The intro already says money-path
  items are not repeated here; keep that.
- Fix the totals line.

## Checks

`bunx prettier --check docs/architecture/known-issues.md docs/architecture/money-path-findings.md`
(use `--write` so the commit hook does not reflow them). Plain wording; no
marketing words.

## Report

- Totals for both docs.
- Per money-path finding: outcome and evidence (file:line on main, batch or
  commit), one line each.
- The known-issues rows you spot-checked and any you moved.
- Anything you were unsure how to classify, and why.
- `git diff --stat`.
