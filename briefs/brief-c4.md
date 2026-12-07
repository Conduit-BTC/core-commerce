# Config C4: UI brand (no Conduit in the shared kit)

Work in `/home/exedev/cc-config-c4` (branch `config-c4`, from main at
55edf418 incl. #88; `bun install` done). Rules: never commit, push, stash,
reset or switch branches; never touch the index; no dev servers or relays;
no public relays; no agents; no GitHub posts; no new dependencies; never
install system packages; no `.github/`; don't edit `docs/architecture/*`.
Don't change `packages/core` except where a ui value is read from core
config today and must instead come from the brand (report it). For template
builds put this shim first on PATH:
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/node-shim`.
Another agent works in parallel on C1 (core config: checkout, pricing,
inventory settings, `templates/sell/src/lib/productStock.ts`, checkout
authorization); PR #89 touches `scripts/templates/*`. Avoid those.

Read first: the design and the audit
(`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/config-design.md`,
`.../scratchpad/configuration-audit.md`, the `packages/ui` and templates
sections, rows with tier conduit-overlay or owner that live in `packages/ui`).

## Goal
`packages/ui` names nothing Conduit-specific: no Conduit hosts, URLs,
wording, theme storage keys or legal text. The template supplies brand
values; Conduit's values live in the `conduit/` overlay.

## Do
1. A small `BrandProvider` + `useBrand()` in `packages/ui` (or props where
   one component needs one value), with a typed `UiBrand`: app name (for
   shared copy), onboarding URL (today `NSTART_URL`), external wallet links
   (Cash App launch link today), checkout loading lines (today 18 jokes),
   theme names and theme storage key, about-page repository label/logo and
   source URL, marketing URL used by legal layout, media-server help links
   (nostr.build plans/tos/privacy). Each has a neutral default that names
   no company (e.g. no loading jokes by default → a plain "Preparing your
   payment…" line; onboarding URL default null → the link is hidden).
2. Templates provide the brand from their store settings / a `brand` block
   in `shop.config.ts` / `sell.config.ts` with neutral values; the
   `conduit/` overlay provides Conduit's (today's values, so Conduit's apps
   look the same). Keep `conduit:check` passing (it checks the overlay
   model).
3. Legal pages: the `packages/ui/src/legal/versions/*` content and
   `ProductLegalVersion.ts` official hosts are Conduit's. Move the Conduit
   legal content and hosts into the `conduit/` overlay (or keep in ui but
   only reachable when the brand supplies them); templates get a neutral
   placeholder legal page that tells the store owner to replace it. The
   generator already leaves Conduit's legal pages out of generated
   projects — keep that true and simpler.
4. "Ditto" operator-name match in `RelaySettingsPanel.tsx` (~2206): leave
   for C2 (relays) but note it.
5. Theme storage key: keep reading the old `conduit:theme-preference` key
   once as a fallback so existing users keep their theme (migration), then
   write the brand's key.

Tests: the kit renders with no brand (neutral defaults, no "Conduit"
string — add a test that scans the built/rendered output or the ui source
for Conduit hosts/wording outside the overlay); Conduit's overlay brand
reproduces today's values; theme key migration.

## Checks and report
`REPO=/home/exedev/cc-config-c4 ~/core-commerce-tools/gate.sh fast`,
`bun run typecheck:tests`, `PATH=<shim>:$PATH bun run template:check`,
`bun run conduit:check`, eslint/prettier. Report: what moved where, the
`UiBrand` shape, tests with fail-before, diff stat, check tails, anything
left for C2/C3.
