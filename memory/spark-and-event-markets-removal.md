---
name: spark-and-event-markets-removal
description: Decision (stated 2026-11-22) to completely remove the Spark wallet integration and event markets work from conduit-mono
metadata:
  node_type: memory
  type: project
  originSessionId: a6860699-919b-441d-ae02-932d7cd99549
  modified: 2026-11-22T20:30:56.699Z
---

On 2026-11-22 the user said of conduit-mono: "We are completely removing the spark wallet integration and event markets work, in particular a lot the churn since September 2".

This supersedes the earlier framing in `devin-conduit-mono.md` (in `/Users/bk/github/conduit/core-commerce-analysis/`), which treats Spark as "deferred to last" and event markets as an open owner decision.

**Why:** Those two features account for most of the Sept–Nov 2026 churn. Git history shows neither existed before mid-August 2026: Spark first lands Aug 20 (`feat(market): add Spark portable wallets (#245)`), event markets Aug 29 (`feat(commerce): add event market pickup handoff`). July and early August have none of it.

**How to apply:** Treat Spark and event markets as out of scope for the rebuild, not as deferred slices, when analysing or planning work in this repo. Still confirm before deleting anything; this records a direction, not a go-ahead for a specific destructive change. See [[conduit-mono-churn-analysis-method]].
