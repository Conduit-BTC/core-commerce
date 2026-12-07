---
name: stacked-pr-merge-handoff
description: Owner merges stacked PRs in one sitting; a PR still based on a stack branch merges into that branch, not main
metadata:
  type: feedback
---
On 2026-12-02 the owner merged #75→#78 in order, but #76–#78 still targeted their stack bases (known-issues-28/29/30), so they merged into those branches and never reached main. Recovered with one PR (#82) from the top branch known-issues-31.

**Why:** GitHub keeps a stacked PR's base when the lower PR merges (the base branch is not deleted), and the owner merges several PRs back to back rather than waiting for me between each.

**How to apply:** before handing a stack to the owner, either (a) say plainly "merge only the PR I name next; I retarget the following one", or better (b) once the bottom PR merges, retarget every remaining PR to main at once and verify each with `gh pr view N --json baseRefName`. Also recall a CI re-run reuses the original merge SHA, so it won't pick up fixes merged to main since; close/reopen for a fresh run. See [[repo-direction-and-todo-order]].
