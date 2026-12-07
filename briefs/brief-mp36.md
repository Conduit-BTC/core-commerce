# Money-path batch 36: acceptance, inventory, what counts as paid (12 items)

Work in `/home/exedev/cc-mp36` (branch `money-path-36`, from main at
dd795d6a; `bun install` done). Rules: never commit, push, stash, reset or
switch branches; never touch the index; no dev servers or relays (keep ports
3000/3001/7777 free); no public relays; no agents; no GitHub posts; no
`api:update` (root API stays 608 names; if a change seems to need a root
export, stop and report); no dependency changes; no `.github/`; do NOT edit
`docs/architecture/*`. Item details: `/home/exedev/cc-docs3/docs/architecture/money-path-findings.md`
(Checklist rows and the sections "Merchant acceptance and inventory", "What
counts as paid", "Other", "Found by the real-payment run"). Open PRs not on
main yet and touching nearby code: #84 (`known-issues-32`: merchant invoice
rule, `merchant-order-publish.ts`, view model) and #85 (`money-path-35`:
`order-lifecycle.ts`, `order-lifecycle-rules.ts`). Avoid editing those
areas unless the item requires it; before you finish, check
`git merge-tree --write-tree origin/known-issues-32 HEAD` and the same for
`origin/money-path-35` would still merge with your working tree's changes
(commit nothing; reason from the diff if needed) and report any overlap.

Money path. Every behaviour change needs a test that fails before it (show
the failure); large finite timers, never Infinity. Minimal fixes in the
owning layer. Never weaken an existing guard; trace the real callers so
nothing legitimate is refused (real orders, records and messages written by
older code, other Nostr clients' messages that follow the spec). If an item
is already fixed, unreachable, or needs an owner decision, say so with
evidence instead of changing it.

## Items (line numbers at dd795d6a)

1. First-use inventory row kept when acceptance fails on stock —
   `engine/merchant/merchant-order-acceptance.ts:318`.
2. Untracked stock accepts any quantity and bumps the revision —
   `platform-web/storage-dexie/merchant-inventory.ts:367`.
3. Inventory publication drops signing and publish errors —
   `merchant-inventory.ts:592` (batch 2 fixed part; finish it: the seller
   must see a failed signature or publish, and a retry must stay possible).
4. Another merchant's acceptance with the same order id is a conflict —
   `merchant-order-acceptance.ts:133` (scope by merchant).
5. Summary roles come from the first order message —
   `protocol/orders/order-summary.ts:164`.
6. Status null with no updates; a later "accepted" replaces "paid" —
   `protocol/orders/order-status.ts:219` (status must never go backwards
   from paid because of a later, lesser update).
7. Message parser compares no order id, author or amount —
   `protocol/orders/order-message.ts:348`.
8. No local record: the buyer's own proof message shows paid —
   `engine/shop/order-tracking/view-model.ts:293` (the owner kept D2: only
   the seller's wallet check or click marks paid; the buyer's own proof may
   show "payment proof sent", not "paid").
9. Payment attempt, proof publish and attempt update failures swallowed —
   `engine/shop/order-payment-service.ts:1973` (surface or record them;
   never turn a paid result into a retryable one).
10. Invoice module: caller's amount, mock skips checks, `delivery_unknown` —
    `engine/merchant/merchant-invoice.ts:563` (batches 24 and 29 fixed
    part; finish what remains).
11. Shipping allocation: `amountSats` wins over `amountMinor` unchecked —
    `protocol/shipping/shipping-policy-allocation.ts:13`.
12. Lightning address published lowercased — `react/useWalletAddress.ts:81`
    (also a known-issues row). A Lightning address's local part may be
    case-sensitive for some providers; publish it as the user entered it,
    compare case-insensitively where comparing.

## Checks and report

`REPO=/home/exedev/cc-mp36 ~/core-commerce-tools/gate.sh fast`,
`bun run typecheck:tests`, `bun run template:check`,
`bun run conduit:check`, eslint and prettier on touched files. Report per
item: verdict (fixed / already fixed / not reachable / needs decision),
change, callers checked, tests with fail-before output; diff stat; overlap
with #84/#85; check tails; one line per item for the money-path update
(and anything new to log).
