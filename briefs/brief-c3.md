# Config C3: store-owner policy keys (first pass)

Work in `/home/exedev/cc-config-c3` (branch `config-c3`; base = main +
#89 + #91 (C4) + #92 (C1), merged; `bun install` done). Rules: never
commit, push, stash, reset or switch branches; never touch the index; no dev
servers or relays; no public relays; no agents; no GitHub posts; no new
dependencies; never install system packages; no `.github/`; don't edit
`docs/architecture/*`. Root API: prefer extending config types; if a new
root name is needed run `bun run api:update` once at the end and list it.
For template builds put this shim first on PATH:
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/node-shim`.

**Parallel agent C2** owns network/relays, endpoints/providers, hosts,
NIP-89, `AuthContext`, `RelaySettingsPanel`, media server, build info, and
may append new groups (`media`, `trust`, `signIn`) at the END of
`ConduitSettingsInput`. Don't touch those. You own the settings groups
below; add yours right after the existing `inventory`/`pricing` groups C1
added.

Read: the design
(`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/config-design.md`)
and the audit (`.../scratchpad/configuration-audit.md`): rows with tier
**owner** (and the ceilings they must stay under). Follow C1's pattern in
`packages/core/src/config.ts`: documented keys (default, unit, range),
validation in `resolveConduitSettings` with one clear error per bad key, no
clamping; engine/react read `config`, protocol gets arguments. Add each key
to the template(s) that read it (`*.config.ts`, commented with its default)
and the AGENTS.md settings tables; the `conduit/` overlays only where
Conduit's value differs.

## Keys (first pass: the ones a store owner plausibly changes)
- `tips.minSats`, `tips.presetsSats` (today 100 and [111, 1111, 11111]).
- `listing.currencies` (subset of the supported price currencies; default
  all), `listing.requireImage` (default true, today's rule),
  `listing.tags.{min,max,maxLength,recommended}`,
  `listing.variations.{maxAxes,maxCombinations,maxValueLength}` — each
  ≤ its ceiling.
- `shipping.blockedCountries` (default: today's list; the owner may add,
  not remove, the locked ones — say which are locked and why, from the
  code), `shipping.strictAddressCountries` (default today's 5).
- `checkout.limits.{maxLines,maxQuantityPerLine}` (≤ ceilings), and the
  checkout-link fragment limits if they are owner-relevant (else leave as
  ceilings and say so).
- `browse.pageSizes.{products,sellers}` — one source for the template's and
  core's page sizes (the audit says they are two different lists that both
  equal 12).
- `search.{minRemoteQueryLength,accountCandidateLimit,profileResults}`.
- `profile.maxLengths` (≤ ceilings).
- `messages.maxLength` / `messages.maxAttachmentBytes` (≤ ceilings).
- Order/shipping note length: one named constant in core for the 2000
  limit (`order-schema.ts` repeats `.max(2000)` eight times) used by the
  schema and by `templates/sell/src/routes/orders.tsx` (the literal
  `maxLength={2000}`); make it `orders.noteMaxLength` only if it can be ≤
  the schema ceiling without breaking parsing of others' orders (likely keep
  as a ceiling constant).
- Bug from the audit: `Math.random()` product id suffix in
  `templates/sell/src/routes/products.tsx` (~317) → a cryptographically
  random id from core (`crypto.getRandomValues`), same format and length so
  existing ids are unaffected; test.

Skip a key (and say why) when the audit shows nothing reads the value, or
when changing it would break other clients' events (then it is a ceiling).

## Checks and report
`REPO=/home/exedev/cc-config-c3 ~/core-commerce-tools/gate.sh fast`,
`bun run typecheck:tests`, `PATH=<shim>:$PATH bun run template:check`,
`bun run conduit:check`, eslint/prettier. Report: keys added (default,
range, where read), keys skipped with reason, tests with fail-before, API
changes, diff stat, check tails.
