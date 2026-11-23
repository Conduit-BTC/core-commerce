---
name: no-test-data-on-public-relays
description: Payment and order tests run on a controlled relay only; a deletion event is not erasure
metadata:
  type: feedback
---

Never publish test listings, orders or profiles to a public relay, even with a plan to delete them afterwards. Run payment tests on a controlled (local) relay; only the wallet's own NWC relay and the Lightning address lookup may leave the machine.

**Why:** On 2026-11-22 my plan said both "publish a low-priced product to `relay.conduit.market`, pay it, delete it" and "test data must not go to a public relay". The user flagged the conflict: "a deletion event should not be treated as erasing the original event from relays. I'd do the payment test on a controlled relay, or explicitly define a safe public-test procedure that uses dedicated accounts and clearly labeled test listings." This supersedes their earlier permission to use `relay.conduit.market` for the test.

**How to apply:** In `core-commerce`, use the single-relay isolation mode (`VITE_E2E_RELAY_URL`, loopback, Vite mock mode; set `VITE_LIGHTNING_NETWORK=mainnet` for real Lightning). A public-relay test needs a written procedure agreed with the user first: dedicated accounts, clearly labelled test listings. Also check plans for rules that contradict each other before acting on them. Related: [[core-commerce-repo-goal]].
