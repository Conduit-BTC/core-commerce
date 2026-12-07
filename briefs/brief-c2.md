# Config C2: Conduit-specific values leave core (relays, endpoints, hosts, keys)

Work in `/home/exedev/cc-config-c2` (branch `config-c2`; base = main +
#89 + #91 (C4) + #92 (C1), merged; `bun install` done). Rules: never
commit, push, stash, reset or switch branches; never touch the index; no dev
servers or relays (ports 3000/3001/7777 free); no public relays (tests use
fakes/in-process relays); no agents; no GitHub posts; no new dependencies;
never install system packages; no `.github/`; don't edit
`docs/architecture/*`. Root API: removing Conduit-named root exports (e.g.
`CANONICAL_APP_RELAY_DEFINITIONS`) is expected here; run
`bun run api:update` once at the end and list every removed/added root name
with a one-line reason. For template builds put this shim first on PATH:
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/node-shim`.

**Parallel agent C3** works on store-owner policy keys in the
`ConduitSettingsInput` groups `tips`, `listing`, `shipping`, `checkout`
(limits/guest contact), `browse`, `search`, `profile`, `messages`, plus
`templates/sell/src/routes/products.tsx` and the order-note length. Don't
touch those. You own: `ConduitNetworkConfigInput`/network resolution,
`config.ts` relay constants, endpoints/providers, app links/hosts, NIP-89
tags, `AuthContext`, `RelaySettingsPanel`, media server, build info. If you
must add to `ConduitSettingsInput`, add a new group (e.g. `media`, `trust`,
`signIn`) at the END of the interface to keep merges easy.

Read: the design (`/home/exedev/cc-config-c2/docs/architecture/` does not
have it yet — use
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/config-design.md`)
and the audit
(`.../scratchpad/configuration-audit.md`): every row with tier
**conduit-overlay** or **operator**, and the C4 leftovers below.

## Owner decision (2026-12-02)
Core names no relay. The templates' config (env defaults in each template's
`src/env.ts` / `.env.example` / `shop.config.ts`, whichever is the template's
visible place) names `wss://relay.conduit.market` as their default relay,
in plain sight and editable. Conduit's full relay registry (read/write/
search/backplane roles, zap relays, DM discovery/fallback, compatibility
order relays) lives in the `conduit/` overlay's config.

## Do
1. **Relays.** Move `CANONICAL_*` relay definitions, `CLAVE_PUSH_RELAY`,
   `CANONICAL_ZAP_PUBLIC_RELAYS`, historical/compatibility order relays and
   `RETIRED_CONDUIT_RELAY_URL` out of core defaults: core derives every role
   from `network.defaultRelay` + optional `appRelays`/`zapRelays`/etc. as
   the config already documents. Add `network.pairingRelays` (remote-signer
   pairing; default: the default relay) and make `AuthContext` use it
   (including under E2E relay isolation). Keep reading stored data that
   names retired/historical relays working: where core filters or routes by
   those lists (order-relay-delivery historical validation, retired-relay
   filtering), the lists become config (`network.historicalOrderRelays`,
   `network.retiredRelays`) supplied by Conduit's overlay; check the
   behaviour for Conduit stays identical (tests).
2. **Relay settings panel** "ditto" operator-name match
   (`RelaySettingsPanel.tsx` ~2206): replace with a relay role/flag from the
   relay definitions.
3. **Endpoints/providers.** The brainstorm.world trust endpoint →
   `trust.providers` (or a single `trust.verifyUrl`, null = off) supplied by
   the overlay; rate sources → `pricing.rateSources` (ids of the existing
   built-in sources; default: the current list, as they are neutral public
   services — say so); media fallback server: wire `VITE_BLOSSOM_SERVER_URL`
   through to `media.fallbackServer` (core default: none or a documented
   neutral choice; Conduit overlay: its value), and make
   `MediaServerPreferencesSection.tsx` use it instead of its literal.
4. **Hosts, keys, links.** Bug-report URL → `app.bugReportUrl`
   (overlay supplies Conduit's); the source-URL / contributors fallback to
   `Conduit-BTC/conduit-mono` in `scripts/vite/build_info.ts` and
   `repository_contributors.ts` → no fallback (unset = hidden) or the
   current repo via env; NIP-89 handler d-tags `conduit-market`/
   `conduit-merchant` → from config (`app.clientTag`-derived defaults),
   overlay keeps Conduit's; DM compatibility host check → config.
5. **Template brand check.** `scripts/templates/template_project.ts`
   allows `relay.conduit.market` ("owner ruling 2"): keep allowing exactly
   that one host in the templates' visible default (per the decision), and
   forbid every other Conduit host/key in generated projects.
6. Comments that say "Unset, the first-party apps use relay.conduit.market"
   (`packages/ui/workbench/env.ts`, templates' `src/env.ts`): update.

Behaviour for Conduit's apps must not change: add a test that resolves the
`conduit/` overlay config and checks the relay roles, zap relays, pairing
relays, trust URL, media server and NIP-89 tags equal today's values. A
neutral-config test: core with only `defaultRelay` names no Conduit host
anywhere in the resolved config.

## Checks and report
`REPO=/home/exedev/cc-config-c2 ~/core-commerce-tools/gate.sh fast`,
`bun run typecheck:tests`, `PATH=<shim>:$PATH bun run template:check`,
`bun run conduit:check`, eslint/prettier. Report: what moved where (table),
new config keys (with defaults), API names removed/added with reasons,
tests with fail-before, diff stat, check tails, anything left for C5.
