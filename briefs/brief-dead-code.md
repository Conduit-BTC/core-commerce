# Remove dead code (owner: "If there is dead code, please make a branch and remove it")

Work ONLY in the worktree `/home/exedev/cc-dead` (branch `remove-dead-code`,
clean at `149284d9`, dependencies installed). You never commit, push, stash,
reset or switch branches; never start dev servers or relays; never spawn
agents; never run `api:update`; never download or run packages that are not
already installed (no `bunx <new package>`); do not touch `docs/`.

## Goal

Delete code nothing uses, with no behaviour change. Smaller is the point.

## Input

A runtime-import scan (`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/unreached2.txt`,
script `.../scratchpad/unreached.ts`, run from the repo root) lists source
files no app entry or package export reaches. It follows runtime imports
only: a file imported only with `import type` shows as "unused" but is used
(for example `engine/shop/checkout-session/scope.ts`, `protocol/cart/model.ts`,
`engine/ports/*`). "tests-only" means only tests (or `exports.ts`) reach it.

## Steps

1. **Clear list (verified zero references):** the 7 harness files in
   `apps/market/src/test-fixtures/`, `apps/merchant/src/test-fixtures/relay-lifecycle-harness.ts`,
   `apps/merchant/src/lib/readiness.ts`, `packages/core/src/engine/shop/order-conversations.ts`.
   Re-check each (grep the basename and path across apps, packages, tests,
   templates, scripts, configs, html) and delete.
2. **`packages/core/src/exports.ts`** (1,354 lines): an older all-in-one
   export list used only by tests and `scripts/publish_nip89_handlers.ts`.
   Point those importers at `internal.ts` or the defining modules, then
   delete it. Then find files reachable only through it (re-run the scan):
   `engine/shop/social-hydrator.ts`, `protocol/catalog/product-social-summary.ts`,
   `platform-web/storage-dexie/product-social-summary-repository.ts`, and
   check `protocol/messaging/private-message-route.ts`,
   `protocol/orders/merchant-order-delivery.ts`, `schemas/index.ts`,
   `types/index.ts` (these may have type-only or runtime importers in live
   code: keep anything live code imports, even type-only). Delete what only
   tests reach, together with the tests that exist only to test it. Keep a
   test if it covers a rule live code still uses (repoint its import).
3. **Every "unused" file in the scan:** decide type-only-used (keep) vs
   dead (delete), with evidence.
4. **Unused exports inside live files:** write a small script with the
   installed `typescript` package (LanguageService `findReferences`, or a
   program-wide identifier pass, your choice) over `packages/core/src`,
   `packages/ui/src`, `apps/*/src`: list exported symbols with no reference
   outside their own file in apps, packages, tests, templates or scripts.
   Exclude: every name on the package root (`packages/core/src/index.ts`,
   605 names, snapshot `scripts/ci/api_snapshot/core_root.txt`) and the
   other package entry points in `packages/core/package.json` / `packages/ui/package.json`
   exports; `internal.ts` re-exports used by tests. For each remaining
   symbol: if used inside its file, drop only `export`; if unused entirely,
   delete the declaration. Then delete any `internal.ts` re-export no test
   uses. Put the script in the scratchpad, not in the repo.
5. Never delete: the legal version files in `packages/ui/src/legal/versions/`
   (kept on purpose), `platform-web/relay/verify-worker.ts` (a worker),
   `engine/ports/*` (interfaces), anything under `templates/` that the
   template generator (`scripts/templates/create_shop.ts`) copies or
   references, generated files (`routeTree.gen.ts`).

## Rules

- No behaviour change: only deletions, `export` removals, and import-path
  changes. If something looks dead but deleting it changes a test outcome
  other than a test of the deleted code itself, keep it and report it.
- The root API stays at 605 names (`bun run api:check` unchanged).
- Prettier clean on touched files.

## Checks (from `/home/exedev/cc-dead`)

```
REPO=/home/exedev/cc-dead /home/exedev/core-commerce-tools/gate.sh fast
```

Green, with fewer tests only where you deleted tests of deleted code (list
them). Boundaries total must not rise above 318 (it may fall).

## Report

Files deleted (lines), exports removed (count per file), tests deleted and
why, files kept that looked dead and why, `git diff --stat` total (lines
removed net), gate tail.
