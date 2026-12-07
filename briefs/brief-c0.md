# C0: confirm and complete the hardcoded-configuration audit (read-only)

Read-only research in `/home/exedev/cc-audit` (detached at current main,
38131e52). Do not edit any file there; do not commit, push, post, start
servers, contact relays, install anything or spawn agents. Write exactly one
file:
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/configuration-audit.md`
(it will be committed later as `docs/architecture/configuration-audit.md`).

Inputs:
- The owner's earlier audit (a gist, written against an older checkout):
  `/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/config-audit/audit.md`.
- The design it feeds:
  `/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/config-design.md`
  (placement rule; phases C1–C5).
- GitHub issue #80 (`gh issue view 80`, read-only).
- How config works now: `packages/core/src/config.ts`
  (`ConduitSettingsInput`, `ConduitConfigInput`, `defineConduitConfig`,
  `conduitAppConfigInput`), each template's `src/env.ts`,
  `templates/*/{shop,sell}.config.ts`, `conduit/*`, `.env.example` files.

Task:
1. Verify every row of the gist against current main: does the value still
   exist, at which `path:line`, with what value? Mark each **confirmed**,
   **moved** (new location), **changed** (new value), **already
   configurable**, or **gone**. Many paths in the gist use old names
   (`db/index.ts`, `schemas/index.ts`, `hooks/…`): find the real current
   file.
2. Find what the gist missed. Search systematically across
   `packages/core/src`, `packages/ui/src`, `templates/*/src`,
   `templates/*/*.config.ts`, `scripts/`, for: URLs and hostnames
   (`https?://`, `wss?://`, domains), hex pubkeys and npubs, `conduit`
   strings in code (not comments), numeric constants named like limits,
   sizes, timeouts, TTLs, intervals, caps, thresholds, percentages, retries
   (UPPER_CASE consts and inline literals in timers/limits), currency and
   country lists, wording that names Conduit in shared UI. Exclude tests,
   generated files, lockfiles and the legal text bodies (list the legal
   files once).
3. Classify every value into exactly one tier, per the design's placement
   rule: **owner** (store settings in `*.config.ts`), **operator** (deploy
   env / endpoints / relays), **integrator** (`advanced.*` tuning),
   **ceiling** (invariant bound; config may only lower), **wire/fixed**
   (protocol constant, storage key, schema version: never config), or
   **conduit-overlay** (Conduit-specific value that must leave core/ui/
   templates for the `conduit/` overlay). Propose the config key name for
   owner/operator/integrator rows, following the design's groups.
4. For the three issue-#80 settings, give exact current code sites
   (every place the 10% allowance, the 5-minute quote age, and the
   low-stock threshold/stock checks are used), and what the shop can know
   about a seller's payment automation today (to settle the low-stock
   "switch to Send order" rule): is there any signed signal (listing tag,
   NIP-89 handler, profile) a shop could read?
5. Divergences and bugs: confirm or correct the gist's §6 list and add any
   new ones (e.g. defaults that disagree between core and templates).

Format: a short intro; a summary table of counts per tier; then sections
per package (core / ui / templates / scripts) with tables
`| Value | Where (path:line) | Current | Status vs gist | Tier | Proposed key |`;
then the issue-#80 section; then divergences. Be complete but terse: one
row per distinct value (group obvious families such as a set of relay
timeouts in one row with all lines). Keep under ~600 lines.

Report back in a few lines: counts per tier, how many gist rows were
confirmed / moved / changed / gone, how many new rows, the #80 findings,
and the top 5 surprises.
