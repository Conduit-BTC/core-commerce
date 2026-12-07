# Protocol rename: "conduit" wire labels -> "commerce" (write new, read both)

Work in `/home/exedev/cc-protocol-rename` (branch `protocol-rename`, based on
`main` 9ed38746 = after the 0.1.0 release; `bun install` done; Bun 1.3.5).
This is money-path code (orders, shipping prices, deletions): be exact.

Rules: never commit, push, stash, reset or switch branches; never touch the
git index; no dev servers, relays, agents or GitHub posts; no public relays;
no new dependencies. For template builds put this shim first on PATH:
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/node-shim`.

## Owner decisions (2026-12-02)

1. Wire **labels** that say "conduit" get the `commerce` family. New builds
   **write only the new name and read both** (old name and new name are
   equivalent on read). Old builds will not understand events from new
   builds; that is accepted (Conduit's apps redeploy from this repository).
2. Event **addresses (d-tags) do not change**: `conduit-shipping-policy`,
   `conduit-default`, `conduit/shopper-presets`,
   `conduit/merchant-shipping-settings`. They are identifiers in existing
   data (products reference the policy address; order-schema checks it).
3. **Browser-only names do not change** (Dexie database names, local key
   store, signer vault, `conduit:*` storage keys, lock names, broadcast
   probe).
4. Public API identifiers (`defineConduitConfig`, `ConduitConfig`,
   `selectConduitShippingOption`, `appendConduitClientTag`, ...) do not
   change. `bun run api:check` must stay unchanged (610 root names).

## The labels (old -> new)

| Where | Old | New |
| --- | --- | --- |
| order-message extension tag, `protocol/orders/commerce-wire.ts`, `protocol/messaging/commerce-message-codec.ts` (and wherever it is written) | `["conduit", "1", type, json]` | `["commerce", "1", type, json]` |
| order companion marker, `protocol/messaging/private-message.ts` | `["conduit", "order-companion", "1", id]` | `["commerce", "order-companion", "1", id]` |
| companion subject | `conduit-order-notification` | `commerce-order-notification` |
| shipping policy marker tag, `protocol/shipping/shipping-policy-model.ts` | `conduit_shipping_table` | `commerce_shipping_table` |
| product tag, `protocol/catalog/product-event.ts` | `conduit_shipping_adjustments` | `commerce_shipping_adjustments` |
| deletion tag, `engine/merchant/product-publishing.ts`, `platform-web/storage-dexie/local-product-write.ts` | `conduit_recovery_attempt` | `commerce_recovery_attempt` |
| settings document format (inside the app-data event), `protocol/shipping/merchant-shipping-settings.ts` | `conduit-merchant-shipping-settings` | `commerce-merchant-shipping-settings` |

Find every other place that writes or reads each label (`git grep` the
string and its constant; tests and fixtures too). Internal-only enum values
that say "conduit" (relay role `"conduit"` in
`protocol/catalog/model.ts` / `engine/merchant/product-deletion-delivery.ts`,
evidence `"conduit-commerce-profile"` in
`protocol/network/relay-settings-model.ts`, the codec's
`protocol: "conduit"`): rename them (e.g. `"app"`, `"commerce-profile"`,
`"commerce"`) **only if** they are never persisted (Dexie records,
localStorage, events) and never exported in a way consumers match on;
otherwise leave them and say why. Check before deciding.

## Design

- One module, e.g. `packages/core/src/protocol/kernel/wire-names.ts` (pick
  the right layer: protocol, no imports from engine/platform), holding each
  label as `{ current: "commerce…", legacy: ["conduit…"] }` or two
  constants, plus small helpers (`isOrderExtensionTagName(name)`,
  `hasWireTag(tags, label)` / `wireTagValues(tags, label)`) so every reader
  accepts both names through one path. Writers use only `current`.
- Readers must treat old and new identically, including the strict checks:
  e.g. the order extension decoder requires exactly one extension tag; with
  both names present (one old, one new) it must still refuse a conflicting
  or duplicated extension exactly as today (count both names together).
  The companion marker, the subject match, the policy marker
  (`shipping-option.ts:370`, `shipping-policy-model.ts:322`), the product
  adjustments tag, the recovery-attempt match (`local-product-write.ts:703`)
  and the settings document format check all accept both.
- Keep `numericTypes`, versions ("1") and payload JSON unchanged.
- Any place that filters tags by name for privacy or rebuilding (e.g.
  `commerce-wire.ts:85` drops `["type","conduit"]`; check
  `merchant-order-publish.ts` and others) must drop/keep both names alike.
- The `conduit` text in core: add the old names only through the one module
  (so the exception is visible in one place). Add a test that fails if a
  new source file in `packages/core/src` writes a `conduit`-prefixed tag
  name outside that module and the decided exceptions (addresses,
  browser-only names, API identifiers). Keep it simple and readable.

## Tests

- For each label: a build writes the new name (and never the old), and a
  reader accepts an event/rumor with the old name and with the new name
  the same way (same parsed result). Use existing fixtures where possible;
  keep old-name fixtures as old-name fixtures (they now test the read of
  old data) and add new-name ones.
- Order extension: one old + one new extension tag in the same rumor is
  refused like two of the same today.
- Shipping: a policy event with the old marker and one with the new
  marker price the same order identically; order-schema still accepts the
  policy coordinate (address unchanged).
- Deletion recovery: an old-name recovery-attempt deletion is still
  recognised.
- Settings document: old-format document still decodes; new saves use the
  new format.

## Checks and report

`REPO=/home/exedev/cc-protocol-rename ~/core-commerce-tools/gate.sh fast`
(all PASS), `bun run typecheck:tests`, `bun run api:check` (unchanged),
`bun run conduit:check`, `bun run config:check`,
`PATH=<shim>:$PATH bun run template:check`, eslint + prettier on changed
files. Report: each label (old -> new) with every write site and read site
you changed (file:line), the internal enums you renamed or kept and why,
the module design, the tests added, anything that could change behaviour
for old data, diff stat, and the check tails. Do not edit docs under
`docs/architecture/` or README (I'll do those).
