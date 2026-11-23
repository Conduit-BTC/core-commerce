# Batch C: the remaining same-name copies that differ

Repo: `/home/exedev/github/conduit/core-commerce-analysis/core-commerce`, branch
`restructure`, clean at the commit you start from. The main session reviews
and commits; you never commit, push, stash, reset or switch branches, never
start dev servers or relays, never spawn agents, never touch `docs/`.

## Goal

Make the codebase smaller by merging duplicated helpers that differ only in
display or technical detail. The input is the list after the `----` line in
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/dedupe/dups.txt`
(paths there are relative to the repo; `packages/core/src/` is sometimes
included). Line numbers may be stale: earlier batches moved code. Batches A
and B already merged identical copies and the owner-ruled ones, and these are
already done, skip them: `isAllowedRelayUrl`, `normalizeLud16`,
`uniqueRelayUrls` (the catalog copy is gone; leave the
`relay-read-provenance.ts` copy), `ShippingConfig`, `getNow`,
`getRetryDelayMs`, `getCurrentAuthenticatedPubkey`, `cloneRelayDelivery`,
`cloneSignedEvent`, `getNwcPayInvoiceAmount`, `hasText`, `getBrowserStorage`,
`getErrorMessage`, `isRecord`, `uniqueStrings`.

## Step 1: sort every remaining group into one of these

- **N, not a duplicate.** Same name, different job: route components and
  `Route`/`FileRoutes*`/`routeTree.gen.ts`, page components, the legal
  version files, module-private constants like `KEY`, `STORAGE_KEY`,
  `FORMAT`, `record`, `save`, `fallback`, `listeners`, `now`, `notify`,
  `testOverrides`, `defaultDependencies`. Leave alone.
- **W, a wrapper.** One copy delegates to the other, binding config, a clock,
  storage or a dependency (for example `engine/wallet/lightning-network.ts`
  over `protocol/checkout/lightning-invoice.ts`, or `engine/catalog/commerce.ts`
  facades over `product-reads.ts`). Leave alone unless the wrapper is
  byte-for-byte pointless (it passes the same arguments through and binds
  nothing); then point its importers at the real one and delete it, provided
  the package root name list does not change.
- **D, a real copy differing only in display or technical detail.** Wording,
  formatting, rounding for display, a timeout value, the shape of an abort
  error, regex spelling of the same pattern, a narrower vs wider type. Merge:
  keep one copy (the more complete or stricter one) in the lowest layer that
  all users may import (`protocol/` if it is pure, else `platform-web/`,
  `engine/`), export it, delete the others, point every importer at it.
- **M, a real copy whose difference could change money, payment, an order's
  state, stock, what is signed or published, or what is stored.** Do not
  merge. Report it with a one-line description of the difference and which
  copy you would keep.

## Rules for merges

- Inside the copy you keep, change nothing except adding `export`; the
  deleted copies' callers adapt only by import changes. If callers need a
  different signature, that group is not D; report it.
- `apps/` may import from `@conduit/core` (root) only if the name is already
  on the root. Do not add or remove root names: `bun run api:check` must say
  unchanged with 769 root names. Never run `api:update`. If an app copy
  cannot be replaced without a new root name, leave it and say so.
- `protocol/` imports only `protocol/` and pure npm packages.
- No `transaction(...)` call changes; nothing inside
  `platform-web/storage-dexie/` changes except import lines.
- Do not write, delete or weaken tests; tests may change import paths only.
- No runtime import cycle.

## Checks before reporting (from the repo root)

```
T=/home/exedev/core-commerce-tools
$T/gate.sh fast
bunx prettier --check <files you touched>
```

The gate must pass with at least 596 tests and 0 failures, and the boundary
total must not rise above 267. Report:

1. A table of every group: name, class (N/W/D/M), what you did, one line why.
2. For each D merge: kept copy path, deleted copy paths, the difference that
   was dropped (one line), number of importers changed.
3. Every M group with the difference and your recommendation.
4. Gate output tail, files touched, lines removed net (`git diff --stat`).
