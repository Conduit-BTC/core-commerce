# Storage step: shared instructions for sub-tasks

You are doing one sub-task of a restructure of `packages/core` in the repo at
`/home/exedev/github/conduit/core-commerce-analysis/core-commerce` (branch
`restructure`). The main session reviews your work and commits it. Read this
whole file before touching anything.

## What the storage step is

Core is one package layered by folder under `packages/core/src`:

- `protocol/` pure rules, no I/O. May import only `protocol/`.
- `engine/` workflows. May import `protocol/` and `engine/` only.
- `engine/ports/` interfaces the engine needs from the outside world.
- `platform-web/` browser implementations. May import `protocol/`,
  `platform-web/` and `engine/ports/` only. Database code goes in
  `platform-web/storage-dexie/`.
- `legacy/` files not yet split. Not checked by the boundary check, but nothing
  in a layered folder should import from it.

The database is Dexie (IndexedDB). The single handle is `db`, exported from
`packages/core/src/platform-web/storage-dexie/database.ts` (re-exported for
now by `packages/core/src/db/index.ts`, which also holds the record types).

The goal of this step: **no file outside `platform-web/storage-dexie/` touches
`db` or opens a Dexie transaction.** Each legacy file that does so today has
its database code moved into a repository module in `storage-dexie`.

## Hard rules

1. **Move code, do not rewrite it.** A moved function keeps its name, its
   signature and its body byte for byte, apart from import paths. No renames,
   no "while I am here" clean-ups, no behaviour changes, no new features, no
   new comments beyond a one-line file header if a new file needs one.
2. **A Dexie transaction never changes scope.** Every
   `db.transaction(mode, tables, callback)` call moves as one piece: same
   mode, same table list, same callback body. Never split a transaction body
   across functions or files, never move a statement into or out of one, never
   add an `await` of anything inside one. A function that runs inside a
   caller's transaction today must still be reached by a plain call chain.
   An extracted function is a plain (non-async) function that returns the
   Dexie promise; the `await` stays at the original call site, inside the
   same `try` block where there was one.
   If a function mixes database calls with other work (relay reads, signing,
   timers) and cannot move whole, extract the smallest enclosing database
   expression or whole transaction into a new named function in the
   repository module and call it from the original place. That is the only
   kind of new function you may write. List every such extraction in your
   report with the original lines.
   When an extracted transaction or expression refers to local variables or
   closures of the function it came from, the new function takes them as
   parameters **with the same names**, so the transaction text stays
   identical (for example a body that uses `normalized.pubkey` and calls a
   local closure `chooseAfterBaseCheck(current)` becomes a function with
   parameters `normalized` and `chooseAfterBaseCheck`). Closures passed in
   this way must not be changed. Code paths around the database call (test
   override branches, `try`/`catch`, in-memory fallbacks, module state) stay
   in the legacy file.
   **Two cases where a same-name parameter is NOT equivalent; check for both
   before extracting, and stop on that transaction and report it instead of
   moving it:**
   (i) the body assigns to a variable declared outside the callback
   (`selectedRows = ...`, `count++`): a parameter only receives a copy, so
   the caller would no longer see the assignment. `bun $S/tools/tx.ts assigns`
   lists every such assignment in the code base.
   (ii) the body uses `this`.
   Also think about any outer `let` the body only reads: passing it by value
   is equivalent only if nothing can reassign it while the transaction is
   in flight. Say in the report which outer `let`s each body reads.
   Naming: one repository module per record type (per table family), named
   `<record>-repository.ts`, e.g. `profile-repository.ts`. If the module
   already exists, add to it. A private function whose name is too vague to
   export (`defaultCache`, `loadCached`) may get a specific exported name in
   the repository module; the legacy file then imports it under its old name
   (`import { dexieNip05VerificationCache as defaultCache }`) so that its call
   sites stay untouched. List every such rename.
3. **No runtime import cycle.** `bun run cycles:check` allows none. A
   repository module must not import the legacy file it came from. So any
   helper the moved database code calls must move too:
   - pure helpers (no I/O, no `config`, no module state) go to the owning
     `protocol/<module>/` folder, in a new file or an existing one that fits,
     imported by its file path (`../../protocol/network/cached-relay-list`).
     Do not add the new file to the folder's `index.ts`: private helper names
     such as `toCachedRow` are too vague for the folder's namespace;
   - if a helper is not pure (it reads `config`, module state, or calls a
     legacy function that does) it stays in the legacy file, and the moved
     database code receives it as a parameter **with the same name**: the
     repository factory or function gains a first parameter (an object of the
     helpers it needs, destructured to the original names on its first line),
     and the legacy file passes its own functions in. The moved body, and
     above all any transaction text, stays identical. Prefer moving a pure
     helper to `protocol/` over injecting it; inject only what cannot move.
     Say in your report which helpers were moved and which were injected, and
     why each injected one is not pure.
4. **Existing repository interfaces become ports.** Where the legacy file
   already declares an interface for its storage (for example
   `XRepository` with a Dexie implementation and an in-memory implementation),
   move the interface to `engine/ports/` (one file per repository, named after
   it), the Dexie implementation to `storage-dexie`, and leave the in-memory
   implementation and everything else where it is unless rule 3 forces it to
   move. Do not invent new port interfaces for plain functions; that is done
   later when a workflow moves into `engine/`.
5. **Public names do not change.** The legacy file keeps exporting every name
   it exported before, by importing the moved code and re-exporting it (follow
   the style of earlier splits, e.g. `git show 9837831c`). `bun run api:check`
   must report "unchanged". Do not run `api:update`.
6. **Do not write tests. Do not delete or weaken tests.** If an existing test
   reaches into a moved function by a deep path, update the path only.
7. **Do not fix bugs you notice.** List them in your report.
8. Do not commit, push, stash, reset or switch branches. Do not spawn other
   agents. Do not touch `docs/`. Never write a wallet connection string
   anywhere. Do not start dev servers or relays.
9. New files in `storage-dexie` import `db` from `./database`, record types
   from the `protocol/<module>` model files where they live (or from
   `../../db` for the few types still declared there), and nothing from
   `legacy/`, `config`, `react/` or `engine/` other than `engine/ports/`.
   If the moved code needs something from one of those (for example it reads
   `config`), stop and report rather than adding the import, unless the
   sub-task brief says otherwise.

## Checks you must run before reporting

From the repo root:

```
S=/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad
$S/gate.sh fast            # typecheck x4, lint, unit tests, cycles, relay, telemetry, api, boundaries
bun $S/tools/tx.ts dump $S/tx-after.json
bun $S/tools/tx.ts diff $S/tx-current.json $S/tx-after.json
bunx prettier --check <every file you touched>
bunx eslint --no-warn-ignored <every file you touched>   # core has no lint script, so the gate does not lint it
```

`tx.ts diff` compares every Dexie transaction call and every use of the `db`
handle with the state before your sub-task (`tx-current.json`). Every
transaction must be reported as "moved intact" or be untouched; "GONE/CHANGED"
or "NEW/CHANGED" lines mean a transaction's text changed and must be explained
or undone. `db` handle uses may only differ where rule 2 forced an extraction.
Do not overwrite `tx-current.json` or `tx-baseline.json`.

The unit test count must stay 537 with 0 failures. The boundary check prints a
total; it must not go up (it should go down or stay level), and `protocol`
must keep zero runtime violations.

## Report format

Reply with:

1. Files created, moved and edited, with line counts.
2. For each moved function or object: name, from, to.
3. Every extraction made under rule 2 (original file and lines, new function).
4. The full output of `tx.ts diff` and the last line of each gate check.
5. Boundary total before and after.
6. Anything you could not do under the rules, and why.
7. Bugs or oddities noticed, not fixed.
