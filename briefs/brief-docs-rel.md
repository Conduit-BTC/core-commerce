# Docs update for the 0.1.0 release (known issues, money path, decisions, README)

Work in `/home/exedev/cc-docs-rel` (branch `docs-release-0.1`, based on
`npm-package` = main + #93-#97: Bun types, config C2, C3, C5, packaging;
main already has batches 32-34, money-path 35-37, C1 #92, C4 #91, docs
#83/#90). Docs only: `docs/architecture/known-issues.md`,
`docs/architecture/money-path-findings.md`,
`docs/architecture/decisions-log.md`, `docs/architecture/configuration-design.md`
(status line only), root `README.md` (Status and Roadmap). Rules: never
commit, push, stash, reset or switch branches; never touch the index; no
servers, relays, agents or GitHub posts (read-only `gh pr view N`, `gh api`
is fine). Plain words, short sentences, the files' existing style and table
columns ("Logged in" / "Fixed in").

## Sources
- What each merged/open PR did: `git log --oneline e6bbdfe9..HEAD`
  (e6bbdfe9 = #83, the last docs update) and `gh pr view <n> --json body`
  for #84-#97.
- The follow-ups and owner decisions collected since #83:
  `/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/docs-followups.md`
  (from the "## Batch 32" section on; the earlier sections are already in
  #83).
- The owner's release scope (2026-12-02): only critical issues before the
  first npm release; non-critical known issues wait; freeze at batch 34.

## Do
1. **known-issues.md** (summary dated 2026-12-03): move every row closed by
   batches 32-34 (#84, #88, #89), C1 (#92: the shipping cost row), #93 (Bun
   types row), C2-C5 where a row is closed (e.g. the mistyped
   `VITE_LIGHTNING_NETWORK` row only if startup validation now catches it —
   check the code) to Completed with the PR. Add the logged follow-ups from
   docs-followups.md as Open rows (one line each), including the fixed-rate
   shipping follow-up and the batch 35-37 money-path follow-ups only if they
   belong here (money-path ones go to money-path-findings.md). Record the
   owner's decisions of 2026-12-02 that closed rows. Add a short line in the
   summary that the open rows are deferred past the 0.1.0 release by the
   owner's ruling, except the ones needing a paid run. Recount totals.
2. **money-path-findings.md**: mark the 30 checklist rows closed by
   batches 32, 35, 36, 37 and C1 (with the PR and, for decided ones, the
   decision); add the new money-path follow-ups from docs-followups.md as
   Open rows; recount.
3. **decisions-log.md**: add the 2026-12-02 rows not yet logged: money-path
   decisions A-E (from batches 35/36), the pinned A-C (from batch 37), the
   config decisions (low-stock buffer as a shop setting; templates' visible
   default relay; fixed-rate shipping confirmed by hand for 0.1.0), the
   release scope (critical only, freeze at batch 34), the npm scope/name/
   license/tag, Bun 1.3.5 everywhere, two parallel sub-agents allowed.
4. **configuration-design.md**: one status line: C0-C5 done (#90-#96) for
   the first pass, with what was skipped pointing to the PRs.
5. **README.md**: Status (2026-12-03) and Roadmap: the release is
   `@conduit-markets/core` 0.1.0 under `next`, templates depend on it,
   configuration (link `docs/CONFIGURATION.md`), Bun 1.3.5; open counts;
   Roadmap next: publish + template re-lock, protocol tag rename, security
   review, then `latest`/1.0; the deferred known issues.

## Checks and report
Prettier `--check` on the edited files (write-fix), recount the totals by
counting rows, `REPO=/home/exedev/cc-docs-rel ~/core-commerce-tools/gate.sh fast`
tail. Report: per file what moved/added, final totals and how counted,
anything in the sources that disagrees with the code.
