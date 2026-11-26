---
name: repo-direction-and-todo-order
description: "Agreed end state (core on npm + shop/sell templates, apps archived) and the owner's required order of work, 2026-11-24"
metadata:
  node_type: memory
  type: project
  originSessionId: f00d5dc8-5d9e-4143-84c8-93a84df6262a
  modified: 2026-11-24T22:18:11.526Z
---

Agreed with the owner on 2026-11-24 ("that matches what I want"): `@conduit/core` is the published package; templates are the vibe-coding starters; Conduit's own shop and seller app become template instances with Conduit settings, and `apps/` is archived on a branch.

Owner's order, verbatim intent:
1. "Make a seller template, we must have it" (`templates/sell`, counterpart of the shop template).
2. Testing, fixes and security updates.
3. Only after the owner confirms everything is correct: invert the template source (templates become the source, apps archived).

**Why:** the template is currently generated from `apps/market`, and every template shop's sellers still need `apps/merchant`, so apps cannot go until both templates exist and are verified.

**How to apply:** do not start the inversion or archive apps early; recorded in `docs/architecture/handoff.md` ("Where the repo is heading") and the decisions log. Related: [[core-commerce-repo-goal]].

Added 2026-11-25:
4. After inverting: rename the "conduit" protocol names in core once (write new names, read old and new); owner chose this ("eventually (b) after inverting").
5. Tidy the repo and add a root `README.md` after the inversion: the owner will transfer `bitkarrot/core-commerce` to the conduit-BTC GitHub org and wants it tidy first. CODEOWNERS cleanup was PR #23.
6. README (added in PR #26) must be updated (a) when the status items are finished and (b) after the move to `Conduit-BTC/core-commerce` (also `handoff.md` and `plan.md` name `bitkarrot/core-commerce`). Repo stays private after the move (open money-path findings); move by GitHub "Transfer ownership", not a fresh blank repo (a same-name repo in the org blocks the transfer).
7. Owner (2026-11-25): transfer the repo to Conduit-BTC only after the inversion is complete and the README and other docs are updated with the latest status; then tell the owner it's time to transfer.
8. To-do for the next paid run (owner asked to keep it queued): the shop's own NWC payments were not recorded as paid on 2026-11-25 (pay_invoice reply had no payment secret, so the attempt stayed unclear and no receipt was sent; the owner's wallets are coinos, which omits it per the 2026-11-24 run). Next run: capture the shop's order record (browser IndexedDB export, no secrets) and try a second NWC provider. Logged in known-issues "From the real-payment run (2026-11-25)".
9. To-do (owner, 2026-11-25): add type-checking for test files (no gate or CI step checks them; root tsconfig reports ~6,900 errors: needs a tests tsconfig with JSX and Bun types, `@types/bun`, then a CI step). Also in the next paid run, try a pay-now order paid from an outside wallet and the buyer's "Report payment to merchant" button.
10. Overnight 2026-11-25/26 (owner asleep, said: inversion, test type-check, template:check in CI, then known-issues fixes; paid run after inversion when they wake). State: `apps-archive` branch = main before inversion (dd3d156c). Stacked PRs, none merged, merge in order: #30 inversion (base main) → #31 test type-check + template-check CI job (base `inversion`) → #33 known-issues batch 1 (base `test-typecheck`) → #34 batch 2 (base `known-issues-1`) → #35 batch 3 (base `known-issues-2`) → #36 batch 4 (base `known-issues-3`) → #37 batch 5 (base `known-issues-4`) → #38 batch 6 (base `known-issues-5`) → #39 batch 7 (base `known-issues-6`) → #40 batch 8 (base `known-issues-7`) → #41 batch 9 (base `known-issues-8`) → #42 batch 10 (base `known-issues-9`) → #43 batch 11 (base `known-issues-10`; holds the backoff #42 needs) → #44 batch 12 (base `known-issues-11`). Tip = known-issues-12 (worktree /home/exedev/cc-ki12; Conduit scratch worktree scratchpad/conduit-wt12). Owner decisions listed in known-issues "Status review (2026-11-26)".. Recordings: /home/exedev/order-run-recordings/{before,after}-inversion.. Retarget each to main as the one below merges (GitHub closed a stacked PR once when its base was deleted: merge without deleting base branches first). Draft #32 was a CI dry run, closed. Conduit's apps after inversion: `~/core-commerce-tools/order-run/conduit-worktree.sh <dir> [commit]` then real-run.sh/order-run-all.sh from <dir>; ports shop 3000, seller 3001.
11. 2026-11-26 day (owner away until 7 pm PST = 03:00 UTC; asked for more known-issues fixes in the background, will do the paid run and review the decisions after). Continued the same stack: #45 batch 13 (base `known-issues-12`) → #46 batch 14 → #47 batch 15 → #48 batch 16 → #49 batch 17 → #50 batch 18 → #51 batch 19 → #52 batch 20 (base `known-issues-19`) → #53 batch 21 (base `known-issues-20`). Tip = known-issues-21 (worktree /home/exedev/cc-ki21; Conduit apps scratch worktree scratchpad/conduit-wt21 at 26a77362, ready for the paid run). Stopped adding batches at 01:35 UTC so the owner reviews a stable tip; 23 open PRs. Each base is the branch of the batch below. Root API held at 608 throughout (two sub-agent attempts to add root names were refused); boundaries 310 → 302. Sub-agent output is reviewed before commit: three batches were sent back once (stale Network review silently winning, checkout wait 9 s → 60 s, expired saved invoice offered longer). The gate tool now type-checks the ui workbench (pushed to `restructure-tools`; `~/core-commerce-tools` is a plain copy, sync via a temp worktree of `origin/restructure-tools`). New owner decisions are logged in the status review of known-issues.md per batch.
12. 2026-11-26 ~02:00 UTC: owner moved the repo to `Conduit-BTC/core-commerce` (private). Local remote updated. PR #56 (base `known-issues-21`, merge last) renames the doc refs and comments out the CI Pages-manifest check (template, not deployed to Cloudflare). Still to do after the stack merges: README latest-status update; Eric write access is the owner's to check.
