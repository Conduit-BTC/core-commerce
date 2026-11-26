---
name: vm-workspace
description: Where the core-commerce restructure work lives, how it moves between machines, and what a new session must read and set up first
metadata:
  type: project
---

The core-commerce restructure runs on throwaway exe.dev VMs. It moved to a VM on 2026-11-23 and, at the owner's request the same day, was prepared to move to another one because the week's Fable credits were nearly used up.

Everything needed is in the private repo `Conduit-BTC/core-commerce` (moved from `bitkarrot/core-commerce` on 2026-11-26; the old address redirects):
- code: `main` (the `restructure` branch was merged and deleted on 2026-11-25); work in progress is on feature branches with open PRs (e.g. `sell-template`, `signin-facade`). `docs/architecture/` holds the notes (start with `handoff.md`);
- branch `restructure-tools`: the working tools, the sub-task briefs and a `memory/` folder with these notes. Check it out with `git worktree add ~/core-commerce-tools restructure-tools`; its README has the setup commands.

Not carried between machines: browser profiles, relay data, scratch output, wallet connections. Nothing on a VM is the only copy of anything that matters.

**How to apply:** on a new machine, clone the repo, check out `main` (or the open PR branch), add the tools worktree, file `memory/` into the session's memory, read `docs/architecture/handoff.md`, run the gate and one order run before changing anything. Before ending a session on a VM, push the working branch, and copy any changed tools and notes into the tools worktree and push that branch too.

Related: [[restructure-working-tools]], [[shortest-path-refactor-first]].
