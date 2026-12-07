# core-commerce restructure: working tools

Scratch tools written on 2026-11-23 during the storage stage. They are not part
of the repository. Run them from the repository root
(`~/github/conduit/core-commerce-analysis/core-commerce`).

- `gate.sh fast|full` runs the handoff checks and prints one line per check
  (`full` adds the three builds and the Playwright browser tests).
- `tools/tx.ts dump <out.json>` fingerprints every `transaction(...)` call and
  every use of the imported `db` handle; `tools/tx.ts diff <before> <after>`
  shows which moved intact and which changed; `tools/tx.ts assigns` lists
  transaction bodies that assign a variable of the enclosing function.
- `tools/dexie-audit.ts [--all]` lists, by static type, every expression
  outside `platform-web/storage-dexie` that is the Dexie database, a table,
  a collection or a where clause.
- `tools/load-apps.ts <label>` starts a local relay and both apps in mock mode,
  loads every static route signed out and signed in with a throwaway key,
  blocks every non-local HTTP request, and reports page errors, sockets and
  the IndexedDB databases. Output goes next to the tools folder under
  `load-apps/<label>/`.
- `storage-recipe.md` is the shared brief the storage sub-tasks were given
  (the rules for moving database code without changing a transaction).

Added during the core split (2026-11-23):

- `tools/purity.ts [--file <path under packages/core/src>]` classifies every
  top-level declaration as pure, impure (with the reason) or a type, following
  dependencies across files.
- `tools/decls.ts dump|diff` fingerprints every top-level declaration of core;
  after a move-only change `diff` must end with `0 changed, 0 gone, 0 new`.
- `review.sh fast|full` stages the work tree, runs both fingerprint diffs, the
  checks and the boundary total (it expects `decls-current.json` and
  `tx-current.json` beside it, dumped at the last commit).
- `split-recipe.md` is the shared brief the split sub-tasks were given.
- `order-run/step.ts <merchant|market> <step file> [label]` runs one step of a
  manual order run in a persistent browser profile against local servers.

Added during the app logic move (2026-11-23):

- `app-recipe.md` is the shared brief the app-logic sub-tasks were given
  (what a move is, where each kind of declaration goes, the checks).
- `move-check/` holds the scripts the sub-tasks used to prove a move changed
  nothing: `verify2.ts` (each declaration compared with `git show HEAD`),
  `bindings.ts` (each identifier still refers to the same declaration),
  `keys.ts` (storage keys, tables, transaction heads), `imports-only.ts`
  (an edited importer changed only its imports), `gen-header.ts`. They were
  last adapted to `apps/merchant`; paths at the top need editing per use.
- `tools/decls.ts` and `tools/purity.ts` now cover `packages/ui` and both
  apps (`purity.ts --pkg apps/market --file lib/x.ts`).
- `order-run/naddr.ts <events.jsonl>` prints the product address to open in
  the buyer app (its home page lists nothing on an isolated relay); the
  relay's events are read from `relay-data/events.jsonl`, not over a socket.
- `step6-notes.md` holds the raw notes behind the docs for that step.

## On a new machine (added 2026-11-23)

This folder is the branch `restructure-tools` of the core-commerce repository.
Check it out beside the code and run everything from the code's root:

```
cd <repo> && git fetch origin && git worktree add ~/core-commerce-tools restructure-tools
bun install && bunx playwright install chromium        # once
bun ~/core-commerce-tools/tools/decls.ts dump ~/core-commerce-tools/decls-current.json
bun ~/core-commerce-tools/tools/tx.ts dump ~/core-commerce-tools/tx-current.json
~/core-commerce-tools/gate.sh full                      # the handoff checks
~/core-commerce-tools/order-run/order-run-all.sh check  # the whole order on a local relay
```

- In the briefs (`*-recipe.md`, `template-brief.md`) `S` or `$S` means this
  folder; they were written with a per-session scratch path that no longer
  exists. Replace it when handing a brief to a sub-task.
- `load-apps.ts` and the order run write their output next to themselves or
  under `RUN_DIR`; nothing they write belongs in git (`.gitignore` covers it).
- `memory/` holds the assistant's notes from the earlier sessions. File them
  into the new session's memory before starting.
- `step6-notes.md` and `template-brief.md` are raw working notes; the
  repository's `docs/architecture/` is the record.


## Briefs and notes (added 2026-12-07)

- `briefs/`: the brief each sub-task was given (configuration stages, known
  issues batches, money path, docs, the inversion, commerce-demo), kept as
  the record of what was asked.
- `notes/`: working notes kept from the session: owner rulings of
  2026-11-24, the configuration design and audit, pending decisions and
  known-issues lists, documentation follow-ups, the 24–25 Nov work log and
  the commerce-demo 0.1.0 release notes.
