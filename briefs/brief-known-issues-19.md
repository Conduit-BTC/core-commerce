# Known issues, batch 19: Orders hook tests, checkout focus ids, failure branches, env reads

Work in `/home/exedev/cc-ki19` (git worktree, branch `known-issues-19`, cut from
`known-issues-18` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-18 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never contact public relays;
never spawn agents; never run `api:update` (the root API must stay at 608;
if a change seems to need a root name, find another way or stop and report);
never download packages or change dependencies; never touch `.github/`.
`docs/architecture/` is mine: read `known-issues.md` ("Status review
(2026-11-26)" at the top, then the checkout screen, seller orders screen,
root splits, settings and export, and real-payment run (2026-11-25)
sections) but do not edit it.

Keep every guard; change no rule about what counts as paid, accepted,
shipped or what stock does. A test per behaviour fix with fail-before
evidence (reverse, run, see it fail, restore); pure refactors need the
existing tests to pass. "Pinned" means a case in a `*.scenario.test.ts`
asserts today's behaviour: change a pinned case only when the item is exactly
that behaviour, and say so. If an item needs a product decision, describe the
options instead of guessing. Stop at a clean point if an item is much bigger
than expected. Each item first: confirm it is still true at this head.

## Items (in this order)

1. **The Orders hooks wiring has no tests** ("Open: the hooks wiring the new
   display rules (the first-read hold, the …" in the real-payment run
   (2026-11-25) section; read the full bullet). Using
   `packages/core/tests/support/render-hook.ts`, add tests for: the
   first-read hold on the buyer and seller Orders hooks (no "missing
   updates" notice before the first read settles), the hand-off
   subscription (an update arriving after mount shows without a reload), and
   the 5 s re-read for the acceptance retry. If a test finds a bug, fix it if
   small and say so; else report it.
2. **First-invalid-field focus uses input ids hard-coded in core**
   (`useCheckoutActions`; the template's `AGENTS.md` says to keep the ids):
   let the screen own them (for example the screen passes a field → element
   id map, or a focus callback, to the hook; core keeps the field order).
   Default to today's ids so a screen that passes nothing behaves as now.
   Update the template's `AGENTS.md` note. Test: a screen with renamed ids
   gets focus on the right field. Fail-before.
3. **The two failure branches of order first and pay now are near copies**
   (checkout screen section): fold the shared part into one helper used by
   both, keeping every difference that a T1/T7 case or batch 14-17 test
   asserts (draft clearing, marker clearing, consume, session-change
   message). Pure refactor; all scenario tests must pass unchanged. If the
   remaining differences make a shared helper less clear than two copies,
   stop and say so instead.
4. **Core still reads the environment directly** in `build-info.ts`,
   `pricing/rates.ts` and `context/AuthContext.tsx` (root splits): route
   these through the config that `configureConduitApp` already receives (the
   way batch 13 added `printRelayMap`), keeping today's defaults. Check both
   templates' `env.ts` and `conduit/` pass what is needed;
   `template:check` and `conduit:check` must pass.
5. **The component kit's workbench is neither typechecked nor built by the
   checks** (settings and export section): find it; if adding it to an
   existing typecheck (the `ui` package's tsconfig or the gate's tsc steps
   via a package script) is small, do it and fix any errors it finds; report
   what it found.

## Checks (in `/home/exedev/cc-ki19`)

```
REPO=/home/exedev/cc-ki19 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 307; api 608.

## Report

Per item: still true? cause (file:line), change (files, line counts), what
the user now sees (if anything), test + fail-before, pinned cases changed;
root API (must be unchanged); check tails; anything unsure; the next 5 open
entries you would fix after these.
