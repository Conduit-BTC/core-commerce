# Moving app logic into core: shared instructions for sub-tasks

You are doing one sub-task of a restructure of the repo at
`/home/exedev/github/conduit/core-commerce-analysis/core-commerce` (branch
`restructure`). The main session reviews your work and commits it. Read this
whole file, and `split-recipe.md` beside it (the rules for moving code inside
core; they apply here too, with the differences below), before touching
anything.

`S` is the scratchpad:
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad`

## Background

The repo has two apps, `apps/market` (the buyer storefront) and
`apps/merchant` (the seller dashboard), a shared component kit `packages/ui`,
and `packages/core`. The goal: an app holds screens, copy and its own
settings; the commerce logic lives in core, so that a new storefront can be
built on core without copying logic. Today each app has a `src/lib` and a
`src/hooks` folder full of logic. This step moves that logic into core.

Core is layered by folder under `packages/core/src`:

- `protocol/<module>/` pure rules and types; may import only `protocol/` and
  pure npm packages. Enforced.
- `engine/<area>/` workflows. Buyer-side workflows go in `engine/shop/`,
  seller-side in `engine/merchant/`; these two may not import each other.
  Shared areas both may import: `engine/catalog/`, `engine/account/`,
  `engine/runtime/`, `engine/messaging/`, `engine/wallet/`.
- `platform-web/` browser code (storage in `platform-web/storage/`, Dexie in
  `platform-web/storage-dexie/`).
- `react/` hooks.

## What a move is

For each app file named in your brief:

1. Run `bun $S/tools/purity.ts --pkg apps/<app> --file <path relative to apps/<app>/src>`
   and read the file. Classify each top-level declaration:
   - **pure rule or plain type** (no I/O, no `config`, no module state, no
     React, takes and returns plain data): goes to `protocol/<module>/`;
   - **workflow** (drives relays, storage, a wallet, a signer, timers, or
     calls core functions that do): goes to the `engine/` folder named in the
     brief;
   - **browser storage** (`localStorage`, `sessionStorage`, `window` state):
     goes to `platform-web/storage/`;
   - **React hook or context**: goes to `react/`;
   - **presentation** (user-facing copy and labels, class names, route paths,
     navigation, anything that returns text or JSX for the screen): stays in
     the app.
2. Move the file with `git mv` to where most of it goes, then move the other
   kinds of declaration to their own files (new, or existing ones that fit).
   If part of the file is presentation, that part stays in the app, in the
   original file, which then imports what it needs from `@conduit/core`.
3. Declarations move verbatim: same name, signature and body; the only
   permitted textual changes are import and export statements, the path in
   an inline `import("...")`, and adding `export` where the other half now
   needs it. No rewrites, no renames, no new functions, no clean-ups.
4. Inside core, import by relative path from the declaring file; never import
   `@conduit/core` or `@conduit/ui` from core (the cycle check counts core
   self-imports as errors). If the app file imports from `@conduit/core`,
   find where each name is declared (`packages/core/src/exports.ts` and
   `index.ts` list every root name with its file) and import it from there.
5. If a declaration cannot move unchanged because it uses something that
   stays in the app (app env or settings, a route, a component, app copy, a
   `@conduit/ui` import), it stays in the app. Say which and why. Do not
   pass the missing thing in as a new parameter; that is a rewrite and is a
   later decision.
6. **Same idea in both apps.** If a core file or exported name with the same
   name already exists (the apps and core often have files of the same name,
   for example `product-listing-delivery.ts`), do not merge or overwrite.
   Give the moved file a distinct name in its engine folder (prefix
   `shop-` or `merchant-` if needed) and, if an exported name would collide
   with an existing core root name, stop on that file and tell me.

## Public names

- Every moved exported name that an app, `packages/ui` or a test still
  imports must be exported from the core package root: add it to
  `packages/core/src/index.ts`, in the block headed
  `// Moved from apps/<app>` (create it at the end of the file if it does
  not exist), as explicit named lists per declaring file. A name nothing
  outside core imports does not go on the root.
- The apps then import those names from `@conduit/core` (the root). Tests
  that imported the app file by path import from `@conduit/core` or from the
  core file by relative path, whichever the test file already does for core
  code. Tests may change import paths only.
- `bun run api:check` will report the added root names: expected. Never run
  `api:update`. No existing root name may disappear or change. List the
  added names in your report.

## Money and stock

Files on the order, payment, checkout and stock paths are marked in the
brief. For those, be exact: nothing but the permitted textual changes, and
confirm for each that every declaration is byte-identical to HEAD (the
`decls.ts` diff must show it as moved unchanged).

## Checks you must run before reporting

From the repo root:

```
$S/gate.sh full            # typecheck x4, lint, unit tests, cycles, relay, telemetry, api, boundaries, builds, browser tests
bun $S/tools/decls.ts dump $S/decls-after.json && bun $S/tools/decls.ts diff $S/decls-current.json $S/decls-after.json
bun $S/tools/tx.ts dump $S/tx-after.json && bun $S/tools/tx.ts diff $S/tx-current.json $S/tx-after.json
bunx prettier --check <every file you touched>
bunx eslint --no-warn-ignored <every file you touched>
```

- `decls.ts diff` covers core, ui and both apps. It must end with
  `0 changed, 0 gone, 0 new` and show the moved declarations as moved
  unchanged from the app to core.
- `tx.ts diff`: a transaction that moves with its function must be reported
  "moved intact"; none may be "changed".
- 537 unit tests and 9 browser tests pass. 0 runtime cycles, 0 core
  self-imports. `protocol` keeps zero runtime boundary violations. The
  boundary total will rise as app workflows enter the checked `engine/`
  folder: report before and after.
- The gate's `api` step failing only for added root names is expected.
- Do not overwrite `decls-current.json` or `tx-current.json`.

Do not commit, push, stash, reset or switch branches. Do not spawn other
agents. Do not touch `docs/`. Do not start dev servers or relays (the gate
starts and stops its own test server). Do not fix bugs you notice; list them.
Do not write, delete or weaken tests.

## Report format

1. For each file in the brief: where it went, what was split off to which
   file, what stayed in the app and why.
2. Names added to the core root.
3. The summary lines of `decls.ts diff` and `tx.ts diff`, any line that is
   not "moved unchanged", and the last line of each gate check.
4. Boundary total before and after.
5. Anything you could not do under the rules, name collisions, and bugs or
   oddities noticed.

## Addendum (applies from the checkout and payment batches on)

- **Error messages are not presentation.** A rule or workflow that returns
  or throws a message as part of its result (a validation error list, an
  `Error` text, a failure reason) moves with its message text unchanged;
  core already holds many such messages. What stays in the app is a
  declaration whose whole job is to produce text, labels, class names or
  routes for the screen (`describe...`, `get...Label`, `get...Copy`,
  `format...ForDisplay`, path builders).
- **Browser storage.** A declaration whose body touches `localStorage`,
  `sessionStorage`, `window` or `document` directly goes to
  `platform-web/storage/<name>.ts` (it may import only `protocol/`,
  `platform-web/` and `engine/ports/`; if it needs an `engine/` declaration
  it stays with the engine file: say so). A workflow that calls it lives in
  `engine/` and imports it from there; that import is counted by the
  boundary check and is expected for now.
- **Database.** Code that touches the Dexie handle `db` or opens a
  transaction goes to `platform-web/storage-dexie/`, under rule 2 of
  `storage-recipe.md` (beside this file; read that rule in full): a
  transaction moves as one piece, same mode, same tables, same callback
  text; a function that cannot move whole has only its smallest enclosing
  database expression or whole transaction extracted, as a plain non-async
  function returning the Dexie promise, with the same-name-parameter rule
  and its two exceptions (assignment to an outer variable; `this`).
  `tx.ts diff` must report each such transaction "moved intact".
- **Secrets.** Never print, log or write a key, a wallet connection string
  or a payment secret anywhere, including your report.
