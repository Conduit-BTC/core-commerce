# Type-check the test files

Work in `/home/exedev/cc-tt` (git worktree, branch `test-typecheck`, cut from
`inversion` at `90b819cc`: the templates are the source, `apps/` is gone;
`bun install` done; I added `@types/bun@^1.4.5` as a dev dependency, already
installed; do not add or change any other dependency). You never commit, push,
stash, reset or switch branches; never start dev servers or relays; never
spawn agents; never run `api:update`; never download packages.
`docs/architecture/` is mine: do not edit it.

## Goal (owner, 2026-11-25)

No gate or CI step type-checks the tests today (`tests/`, `packages/core/tests/`,
`tests/browser/` has its own tsconfig: check whether it is checked anywhere).
The root `tsconfig.json` reports ~6,900 errors because it has no `include`, no
JSX setting and had no Bun types. Make the test files type-checked and keep
them at zero errors.

1. Add a tests tsconfig (e.g. `tsconfig.tests.json` at the root, or
   `tests/tsconfig.json` + `packages/core/tests/tsconfig.json`; pick the
   simplest that covers every `*.test.ts(x)` and test helper the repo runs
   with `bun test`, and `tests/browser/` if it is not already covered) with
   the compiler settings the code under test needs (JSX as the templates use
   it, module resolution matching the packages, `types: ["bun"]`, the same
   path aliases the tests rely on at run time). Use the native compiler the
   repo already uses (`node_modules/@typescript/native/bin/tsc`). Decide what
   to do with the root `tsconfig.json` (fix it to be useful, or make it a
   solution file / remove it if nothing uses it; say why).
2. Add `bun run typecheck:tests` and include it in the root `typecheck`
   script.
3. Fix every type error in the test files. Test-only changes: correct types,
   narrow unions, type fixtures properly (`satisfies`), remove dead casts. No
   `@ts-ignore` / `@ts-expect-error` / `any` to silence errors unless a test
   deliberately passes an invalid value, and then `@ts-expect-error` with a
   short reason. If an error shows a real bug or a wrong type in non-test
   source, do not change the source: list it (file:line, what is wrong).
   Tests must still pass unchanged in what they assert.
4. CI: add a step running `bun run typecheck:tests` to `.github/workflows/ci.yml`
   in the job that runs `bun test` (match its style; it must count for the
   required result if that job feeds one).

## Checks (in `/home/exedev/cc-tt`)

```
bun run typecheck:tests      # 0 errors
REPO=/home/exedev/cc-tt /home/exedev/core-commerce-tools/gate.sh fast
bun run template:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

## Report

The tsconfig(s) and settings chosen and why, what happened to the root
tsconfig, the error count before (with the new config) and after, the kinds
of fixes (grouped, with counts), every `@ts-expect-error` added and why, any
source bugs or wrong types found (not fixed), the CI change, check tails,
anything unsure.
