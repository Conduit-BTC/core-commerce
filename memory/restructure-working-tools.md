---
name: restructure-working-tools
description: Where the scratch tools for the core-commerce restructure are kept on the VM (checks runner, fingerprints, move checks, browser loader, order-run scripts, sub-task briefs) and how sub-tasks were briefed and reviewed
metadata:
  type: reference
---

Scratch tools for the core-commerce restructure live in `/home/exedev/core-commerce-tools/` on the VM (outside the repo, so they survive a cleared scratchpad). Its `README.md` lists them: `gate.sh fast|full` (the handoff checks, one line each), `tools/tx.ts` (fingerprints every transaction and `db` use; `dump`, `diff`, `assigns`), `tools/dexie-audit.ts` (type-based list of Dexie handles outside `platform-web/storage-dexie`), `tools/load-apps.ts` (local relay plus both apps in mock mode, every route signed out and signed in with a throwaway key, non-local HTTP blocked), and `storage-recipe.md` (the shared brief given to the storage sub-tasks). Run them from the repo root. Verify they still exist before relying on them.

How the storage stage (2026-11-23) was run, which worked and the owner did not object to: one sub-agent at a time, each given the shared brief plus a short file-specific brief; the sub-agent does not commit; the main session reviews the diff, re-runs the checks and the transaction diff itself, then commits and pushes. For risky moves the sub-agent also runs the same call sequence on fake-indexeddb against the code before and after and compares transcripts.

Related: [[shortest-path-refactor-first]], [[vm-workspace]].

Added 2026-11-23 for the app-logic move (same process, same division of work): `app-recipe.md` (shared brief for moving `apps/*/src/lib` and `hooks` and `packages/ui` logic into core without changing a declaration's text), `split-recipe.md` (the core split brief), `move-check/` (per-declaration comparison with HEAD, identifier binding check through the type checker, storage key check, imports-only check), `review.sh fast|full` (what the main session runs before each commit; needs `decls-current.json` and `tx-current.json` dumped at the last commit), `order-run/` (step scripts for the checkpoint order on a local relay) and `step6-notes.md`. Each sub-task ended with the `api` check failing only on added root names; the main session then ran `bun run api:update` itself and re-ran everything.

Since 2026-11-23 the tools are also the branch `restructure-tools` of the repo (see [[vm-workspace]]); the scripts take the repo from the current directory or `REPO`, not from a fixed path. Model routing used in practice that day: Opus 5.5 at high for mechanical moves, Fable at xhigh for storage, payment, checkout and stock moves; when Fable credits ran low the owner asked to stop using Fable, so the remaining template and documentation work is to be done on Opus, keeping Fable for money-path changes.


Staging trap (hit twice on 2026-11-24): when a sub-task used `git mv`, the old path is gone from both index and work tree, so a `git add <old path> ...` aborts the WHOLE add with "pathspec did not match", and a following `git commit` then records only the staged rename (HEAD content). Always run `git diff --cached --name-status -M` before committing a staged set, chain with `&&`, and prefer `git add -A -- <dirs>` with exclusions over naming deleted paths. Recovery if it happens before push: `git reset --soft HEAD~N && git reset`, then restage.
