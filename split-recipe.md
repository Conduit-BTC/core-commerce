# Splitting a legacy file: shared instructions for sub-tasks

You are doing one sub-task of a restructure of `packages/core` in the repo at
`/home/exedev/github/conduit/core-commerce-analysis/core-commerce` (branch
`restructure`). The main session reviews your work and commits it. Read this
whole file before touching anything.

## Background

Core is one package layered by folder under `packages/core/src`:

- `protocol/<module>/` pure rules and types. No I/O, no `config`, no
  module-level state. May import only `protocol/` and pure npm packages
  (`zod`, `nostr-tools`, `@noble/*`, `@scure/*`). Enforced by a check.
- `engine/<area>/` workflows (sequencing, retries, reads and publishes).
- `engine/ports/` interfaces the engine needs from the outside world.
- `platform-web/` browser implementations (relay transport, signers, Dexie
  storage in `platform-web/storage-dexie/`).
- `wallets/`, `react/` as named.
- `legacy/` files not yet split. This step empties it, one file at a time.

A legacy file mixes pure rules with code that is not pure. **Splitting a file
means: its pure declarations move to `protocol/`, the rest moves to the
destination folder named in your brief, and the legacy file is gone.**

`S` below is the scratchpad:
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad`

## The analysis you start from

```
bun $S/tools/purity.ts --file legacy/<name>.ts
```

prints every top-level declaration of the file as `pure`, `IMPURE` (with the
reason: an I/O global, an I/O package, `config`, module-level state, or a
dependency on another impure declaration, possibly in another file) or `type`.
Treat it as a strong guide, not as proof: read each declaration you move.
Things the tool cannot see and that make a declaration NOT pure: it takes a
database handle, a signer, a relay pool, a `fetch` function or a clock-driven
scheduler as a parameter and its job is to drive that I/O; it reads or writes a
test-override object; it mutates an argument that is module state elsewhere.
A function that only takes plain data and returns plain data is pure even if
it is long. `Date.now()` and `Math.random()` as defaults are tolerated where
the code already has them.

## Hard rules

1. **Move code, do not rewrite it.** A moved declaration keeps its name,
   signature and body byte for byte. The only permitted textual changes are:
   import and export statements; the path inside an inline `import("...")`
   type or a dynamic `await import("...")` (it must name the same module at
   its new location); adding `export` to a declaration that the
   other half now needs; nothing else. No renames, no clean-ups, no behaviour
   changes, no new functions, no new comments beyond a one-line header on a
   new file, no deleted comments (a comment travels with the declaration it
   sits above).
2. **What goes to `protocol/`.** Every declaration that is pure, and every
   type declaration whose own dependencies are all in `protocol/` (or move
   with it). They go to the file named in your brief. If a pure declaration
   depends (as a value or in its types) on something that is not in
   `protocol/` and does not move in this sub-task (a type from `engine/`,
   `platform-web/`, `schemas/`, `db/`, `types/` or another legacy file), it
   stays with the remainder; list every such declaration in your report with
   what blocks it. Never import anything outside `protocol/` from a
   `protocol/` file, not even as a type.
   Module-level state (`let`, a module-level `Map`/`Set`/`WeakMap`, a cache)
   never goes to `protocol/`.
   A private pure helper that is used only by declarations that stay in the
   remainder stays with them (it is part of that workflow); a pure helper
   used by both halves goes to `protocol/` and gains `export`.
3. **What happens to the rest.** The remainder moves with `git mv` to the
   destination path named in your brief and imports the pure half from
   `protocol/` by file path. If nothing remains, the legacy file is deleted.
   If nothing is pure, the file just moves. The remainder does not re-export
   the moved names: every importer is pointed at the file that now declares
   the name it imports.
4. **Importers.** Update every importer in `packages/core/src`,
   `packages/core/tests`, `packages/ui`, both apps, root `tests/` and
   `scripts/`. Import statements only. Use the type checker to find them
   all. Tests may change import paths only.
5. **Public names do not change.** `packages/core/src/legacy/index.ts` (the
   legacy barrel, re-exported by the package root) and
   `packages/core/src/index.ts` must export exactly the same names as before.
   Where the barrel has `export * from "./<name>"`, replace it with
   `export { ...exact names... } from "<new path>"` lines (use
   `export type { ... }` or inline `type` for type-only names) listing
   exactly the names the old file exported, split by where each now lives. A
   name that was private and gained `export` only for the other half must not
   appear in the barrel. `bun run api:check` must print "unchanged". Never
   run `api:update`: the main session does that.
   Subpaths: if an app, `packages/ui`, a test or a script imports the file
   through a package subpath (`@conduit/core/legacy/<name>`,
   `@conduit/core/protocol/<name>`), change that import to the path of the
   file that now declares the name (the `exports` map already has the
   patterns `./protocol/*`, `./engine/*`, `./platform-web/*`). Do not add
   alias entries to `packages/core/package.json`: the cycle check resolves
   `@conduit/core/*` by file path and ignores aliases. If `package.json`
   already has an explicit alias entry that points at the file you are
   splitting, repoint it only if every name imported through it now lives in
   one file; if nothing in the repo imports through it, delete the entry.
   Either way `api:check` will then report a change in the entry-points
   snapshot (not in the root names): that is expected, say so, and the main
   session updates the snapshot. The root name list must still be unchanged.
   `scripts/ci/relay_policy.ts` names some files by path (the
   `configuredGrantOwners` set and the `transports` map). If a file you move
   is listed there, update the path in that list to the file that now holds
   the code the entry is about, change nothing else in the script, and say
   so. `bun run relay:check` must still pass.
6. **No runtime import cycle.** `bun run cycles:check` allows none.
7. **Do not touch database code.** Nothing inside
   `platform-web/storage-dexie/` changes except import paths, and no
   `transaction(...)` call anywhere changes.
8. Do not fix bugs you notice; list them. Do not write, delete or weaken
   tests. Do not commit, push, stash, reset or switch branches. Do not spawn
   other agents. Do not touch `docs/`. Do not start dev servers or relays.

## Checks you must run before reporting

From the repo root:

```
S=/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad
$S/gate.sh fast                      # typecheck x4, lint, unit tests, cycles, relay, telemetry, api, boundaries
bun $S/tools/decls.ts dump $S/decls-after.json
bun $S/tools/decls.ts diff $S/decls-current.json $S/decls-after.json
bun $S/tools/tx.ts dump $S/tx-after.json
bun $S/tools/tx.ts diff $S/tx-current.json $S/tx-after.json
bunx prettier --check <every file you touched>
bunx eslint --no-warn-ignored <every core file you touched>
```

- `decls.ts diff` compares every top-level declaration of core before and
  after. Each declaration you moved must appear under "moved unchanged". The
  summary line must say `0 changed, 0 gone, 0 new`. If it does not, undo
  whatever changed a declaration's text, or explain each line.
- `tx.ts diff` must show `0 changed or new` transactions.
- The unit test count must stay 537 with 0 failures. `api:check` must say
  "unchanged" for the root names (see rule 5 for the one permitted
  entry-points difference). `protocol` must keep zero runtime boundary
  violations.
- The boundary total may rise when the remainder leaves `legacy/` (an
  unchecked folder) for a checked one: its existing imports are then counted.
  Report the total before and after and the added lines for the files you
  moved (`bun scripts/ci/check_boundaries.ts --enforce protocol --list`). No
  line may be added for any other file.
- Do not overwrite `decls-current.json` or `tx-current.json`.

## Report format

1. Files created, moved, deleted and edited, with line counts.
2. What went to `protocol/` (names) and what stayed with the remainder.
3. Pure declarations left behind, each with what blocks it.
4. The summary lines of `decls.ts diff` and `tx.ts diff`, any line of
   `decls.ts diff` that is not "moved unchanged", and the last line of each
   gate check.
5. Boundary total before and after, with the added lines.
6. Barrel and `package.json` changes.
7. Anything you could not do under the rules, and bugs or oddities noticed.
