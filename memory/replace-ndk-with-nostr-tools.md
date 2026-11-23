---
name: replace-ndk-with-nostr-tools
description: Requirement (2026-11-22) to remove NDK from core-commerce in favour of nostr-tools; nostrify is doubtful
metadata:
  node_type: memory
  type: project
  originSessionId: a6860699-919b-441d-ae02-932d7cd99549
  modified: 2026-11-22T21:38:55.631Z
---

On 2026-11-22 the user said: "we need to replace all instances where we use NDK with nostr-tools or nostrify, i'm not sure if nostrify is maintained and up to date but nostr-tools is likely to be maintained for the long term".

npm registry check that day: nostr-tools 2.26.1 released 2026-11-15, about 622k weekly downloads; @nostrify/nostrify 0.55.1 last released 2026-09-03, about 6k weekly, and it depends on nostr-tools; @nostr-dev-kit/ndk 3.0.3 last released 2026-02-23. My recommendation was nostr-tools only.

**Why:** NDK has had no release since February 2026; the user wants a dependency that will be maintained long term.

**How to apply:** Treat NDK removal as a requirement for [[core-commerce-repo-goal]]. It bears on the rollback-versus-delete-forward choice: conduit-mono `main` already has most of this done (NDK in 15 non-test files, 44 mentions; migration commits dated 2026-09-30), while the Aug 21 cut `d15eafe5` has it in 38 files, 338 mentions. Re-check the registry before relying on the dates above.
