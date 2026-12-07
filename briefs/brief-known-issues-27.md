# Batch 27: restructure leftovers, code structure (and the approved root API change)

Work in `/home/exedev/cc-ki27` (git worktree, branch `known-issues-27`, cut
from `main` at e981bb01; `bun install` done). You never commit, push, stash,
reset or switch branches; never start dev servers or relays (tests and
builds are fine; keep ports 3000, 3001, 7777 free); never contact public
relays; never spawn agents; never post to GitHub; never download packages or
change dependencies; never touch `.github/`. Do not edit
`docs/architecture/known-issues.md` or `decisions-log.md` (PR #73 changes
them): list the doc lines you would add in the report. You may edit
`docs/architecture/restructure-map.md` (item 10) and `templates/*/AGENTS.md`
if a rule or name there changes.

**Root API:** the owner allowed (2026-12-01) changing the root API for items
9 only: remove two exports and add the display helpers. Run
`bun run api:update` for that, and report the new count and the exact names
added/removed. No other root name may change.

Read each item's bullet in `docs/architecture/known-issues.md` first (find it
by the row name; the last column names its section). Confirm it is still
true. Pure refactors: existing tests must pass unchanged; behaviour changes:
a test with fail-before evidence. "Pinned" scenario cases change only if the
item is exactly that behaviour. Don't grow files already over 500 lines if
you can avoid it. Stop at a clean point if this grows past ~1,500 changed
lines and report what is left.

## Items

1. **Payment service calls storage directly in five places**
   (`engine/shop/order-payment-service.ts` ~441, 448, 563, 620, 2170): go
   through the repositories it already uses elsewhere (or one new narrow
   repository function each), so the service imports no Dexie access.
2. **Shipping policy form calls `crypto.randomUUID()` in protocol**: protocol
   must stay pure; take the id from the caller (engine/react) or an injected
   generator.
3. **Price preference hook holds browser storage and module state**: move
   the storage and module state behind a platform-web store; the hook only
   reads and writes through it.
4. **Conversation `textQuery` and thread `limit` never applied**
   (`engine/catalog/commerce.ts` ~3779-3844): apply them where they are
   accepted, or remove the parameters if no caller passes them (show which).
   Test whichever behaviour you keep.
5. **Publishing workflow comment sits in the rules file**
   (`order-publish-rules.ts`): move it to the module that does the work.
6. **`db` still exported from `internal.ts` for tests**: tests import the
   storage module they need directly; remove the export (internal entry, not
   root).
7. **Four wallet functions share names with protocol ones**: rename the
   engine (or protocol) side so each name is unique; update callers.
8. **About 600 lines of pure helpers inside shopper trust**: move the pure
   helpers to `protocol/` (their natural home), leaving the engine/react part
   thin. Pure refactor.
9. **Root API (owner-approved):** remove the unused root exports
   `ConduitBrowserLocation` and `inferConduitAppOrigin`; and resolve "Display
   copies blocked by the root name list" (`formatSats`, `titleCase`,
   `withTimeout`, `getConversationPreview`, `sameSignedEvent`): give each one
   home in core, export it as needed, and delete the copies in the templates
   and elsewhere. Keep each function's behaviour (a test pins
   `getConversationPreview`'s wording). `api:update`, report the count.
10. **Restructure map uses old app paths**: update
    `docs/architecture/restructure-map.md` (and `.json` if it is the source)
    from `apps/market`/`apps/merchant` to `templates/shop`/`templates/sell`
    where the text describes today's code; leave historical statements.
11. **Checkout hooks carry lint-disable lines on deps arrays** (6 + 3): fix
    the dependency arrays properly (stable callbacks or refs) and remove the
    disables, without changing behaviour; existing checkout tests must pass.
12. **Settled-stock filter still copied inline** (two copies): one shared
    function.

## Checks (in `/home/exedev/cc-ki27`)

```
REPO=/home/exedev/cc-ki27 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 300 (should go down); api: only item 9's
change.

## Report

Per item: still true? what changed (files, line counts), tests (fail-before
for behaviour changes), pinned cases changed. Root API count and names.
Boundaries before/after. The known-issues lines you would add (one Fixed
bullet per item). Check tails. Anything unsure or left.
