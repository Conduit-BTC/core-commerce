---
name: conduit-mono-churn-analysis-method
description: How to measure conduit-mono churn so numbers match devin-conduit-mono.md and months compare fairly
metadata:
  node_type: memory
  type: reference
  originSessionId: a6860699-919b-441d-ae02-932d7cd99549
  modified: 2026-11-22T21:29:32.780Z
---

To reproduce the churn figures in `/Users/bk/github/conduit/core-commerce-analysis/devin-conduit-mono.md` (1.51M lines for Sep 2 – Nov 12, 2026), use `git log main --no-merges --numstat` and sum adds+dels. Verified 2026-11-22: this gives 1,510,497.

Things that make comparisons misleading:

- Commit counts are not comparable across months. Through August 2026 `main` is one squashed commit per PR; from September it includes unsquashed branch commits. Compare line churn, not commit counts.
- Path matching on `spark|breez` and `event-?market` undercounts, because feature commits also edit shared files (`commerce.ts`, `checkout.tsx`, `useWallets.ts`, `Wallets.tsx`). Report both the path-level and the whole-commit figure as a range.
- November 2026 is dominated by test-suite deletion (#779, #792), which touches nearly every domain.
- Author identities need merging: Eric FJ and James Tsetsekas each have two; d3vv3 also appears as "db".

To typecheck a scratch copy without installing: `git archive main | tar -x` into a scratch dir, symlink `node_modules` (root and each of `apps/market`, `apps/merchant`, `apps/address-gateway`, `packages/core`, `packages/ui`) from the installed checkout at `/Users/bk/github/conduit/conduit-mono`, then in each package run `bun ../../node_modules/@typescript/native/bin/tsc --noEmit -p .`. Verified 2026-11-22: untouched `main` gives 0 errors. Caveat: the symlinked `@conduit/core` workspace link points at the other checkout, so a few missing-module errors can be masked.

Related: [[spark-and-event-markets-removal]], [[core-commerce-repo-goal]].
