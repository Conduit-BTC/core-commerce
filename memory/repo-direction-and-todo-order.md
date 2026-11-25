---
name: repo-direction-and-todo-order
description: "Agreed end state (core on npm + shop/sell templates, apps archived) and the owner's required order of work, 2026-11-24"
metadata:
  node_type: memory
  type: project
  originSessionId: f00d5dc8-5d9e-4143-84c8-93a84df6262a
  modified: 2026-11-24T22:18:11.526Z
---

Agreed with the owner on 2026-11-24 ("that matches what I want"): `@conduit/core` is the published package; templates are the vibe-coding starters; Conduit's own shop and seller app become template instances with Conduit settings, and `apps/` is archived on a branch.

Owner's order, verbatim intent:
1. "Make a seller template, we must have it" (`templates/sell`, counterpart of the shop template).
2. Testing, fixes and security updates.
3. Only after the owner confirms everything is correct: invert the template source (templates become the source, apps archived).

**Why:** the template is currently generated from `apps/market`, and every template shop's sellers still need `apps/merchant`, so apps cannot go until both templates exist and are verified.

**How to apply:** do not start the inversion or archive apps early; recorded in `docs/architecture/handoff.md` ("Where the repo is heading") and the decisions log. Related: [[core-commerce-repo-goal]].

Added 2026-11-25:
4. After inverting: rename the "conduit" protocol names in core once (write new names, read old and new); owner chose this ("eventually (b) after inverting").
5. Tidy the repo and add a root `README.md` after the inversion: the owner will transfer `bitkarrot/core-commerce` to the conduit-BTC GitHub org and wants it tidy first. CODEOWNERS cleanup was PR #23.
6. README (added in PR #26) must be updated (a) when the status items are finished and (b) after the move to `Conduit-BTC/core-commerce` (also `handoff.md` and `plan.md` name `bitkarrot/core-commerce`). Repo stays private after the move (open money-path findings); move by GitHub "Transfer ownership", not a fresh blank repo (a same-name repo in the org blocks the transfer).
7. Owner (2026-11-25): transfer the repo to Conduit-BTC only after the inversion is complete and the README and other docs are updated with the latest status; then tell the owner it's time to transfer.
8. To-do for the next paid run (owner asked to keep it queued): the shop's own NWC payments were not recorded as paid on 2026-11-25 (pay_invoice reply had no payment secret, so the attempt stayed unclear and no receipt was sent; the owner's wallets are coinos, which omits it per the 2026-11-24 run). Next run: capture the shop's order record (browser IndexedDB export, no secrets) and try a second NWC provider. Logged in known-issues "From the real-payment run (2026-11-25)".
9. To-do (owner, 2026-11-25): add type-checking for test files (no gate or CI step checks them; root tsconfig reports ~6,900 errors: needs a tests tsconfig with JSX and Bun types, `@types/bun`, then a CI step). Also in the next paid run, try a pay-now order paid from an outside wallet and the buyer's "Report payment to merchant" button.
