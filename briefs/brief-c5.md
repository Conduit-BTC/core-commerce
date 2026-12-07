# Config C5: defaults module, ceilings, advanced tuning, generated CONFIGURATION.md

Work in `/home/exedev/cc-config-c5` (branch `config-c5`, based on
`config-c3` = main + C2 (#94) + C3 (#95); `bun install` done; this machine
runs Bun 1.3.5, the version CI uses). Rules: never commit, push, stash,
reset or switch branches; never touch the index; no dev servers or relays;
no public relays; no agents; no GitHub posts; no new dependencies; never
install system packages; no `.github/` except adding one CI step for the
doc check if the existing CI runs a script list you can't extend otherwise
(say so); don't edit `docs/architecture/*`. For template builds put this
shim first on PATH:
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/node-shim`.
**A parallel agent** in `/home/exedev/cc-npm-package` renames the workspace
packages `@conduit/*` → `@conduit-markets/*` and edits package manifests,
`scripts/templates/*` and import specifiers across the repo. Don't rename
anything, don't touch package.json files or `scripts/templates/*`, and keep
your import lines minimal.

Design: `/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/config-design.md`
(sections 1-3, 7 and phase C5); audit rows with tiers **integrator** and
**ceiling**: `.../scratchpad/configuration-audit.md`. Current config:
`packages/core/src/config.ts` (C1-C3 added settings groups with inline
validation via `resolveNumberSetting` etc.).

## Do (first pass; keep it tight, Thursday-morning release)
1. **Ceilings module** `packages/core/src/protocol/limits.ts`: collect the
   invariant bounds the C1-C3 settings are validated against (tag/variation
   ceilings, profile field lengths, attachment bytes, checkout-link
   limits, ORDER_NOTE_MAX_LENGTH, MAX_STOCK, tip max, page-size max, and
   the parser ceilings the audit lists: title 200, summary 5000, 12 images,
   message 4000, attachment 8 MiB, payment leases, password minimum 16),
   each with a one-line "why fixed". Re-export from where they live today
   (or move them, keeping the old export names as aliases) so nothing else
   changes. No behaviour change.
2. **Defaults in one place.** `packages/core/src/config-defaults.ts`: one
   frozen object of every settings default (C1-C3 groups + C2 media/trust/
   pricing.rateSources), used by `resolveConduitSettings` instead of inline
   literals. No behaviour change (config-define tests must still pass).
3. **All errors at once.** Make `defineConduitConfig` collect every bad
   key and throw one error listing them all (keep each message's wording;
   the existing tests that match one message must still pass, e.g. with
   `toThrow(message)` substring matching).
4. **`advanced` group (integrator tuning), first pass.** Add
   `ConduitConfigInput.advanced` with a small set of the audit's integrator
   rows that have a clear owner reason and a single read site: relay
   publish/read timeouts, NWC connect timeouts, outbox retry timing, profile
   cache TTL/limit, rate-feed timeout. Defaults = today's values; validated
   ranges; read inside functions (never at import time — a test enforces
   it). Skip anything that would need threading through many files; list
   skipped rows with a reason.
5. **`docs/CONFIGURATION.md`, generated.** A script
   (`scripts/config/generate_configuration_doc.ts`, run by
   `bun run config:doc`) writes a table per group: key, who sets it
   (store setting / env / advanced), default, range, what it does — taken
   from `config-defaults.ts` plus the doc comments or a small metadata
   table next to the defaults. A check (`bun run config:check`, and added to
   the gate's/CI's existing script list if there is one that `gate.sh`
   or CI runs — find it) fails when the doc is out of date or a settings
   key has no entry. Mention it in the root README's Use-the-templates
   section in one line.

Tests: limits re-exports equal the old values; defaults object equals the
resolved defaults; a config with three bad keys reports all three; the doc
check fails on a missing key (fail-before for each new behaviour).

## Checks and report
`REPO=/home/exedev/cc-config-c5 ~/core-commerce-tools/gate.sh fast`,
`bun run typecheck:tests`, `PATH=<shim>:$PATH bun run template:check`,
`bun run conduit:check`, `bun run config:check`, eslint/prettier. Report:
files, keys added to `advanced`, rows skipped, tests with fail-before, API
changes (run `bun run api:update` once at the end if root names change;
list them), diff stat, check tails.
