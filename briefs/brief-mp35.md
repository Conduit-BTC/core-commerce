# Money-path batch 35: the buyer's payment record (13 items)

Work in `/home/exedev/cc-mp35` (branch `money-path-35`, from main at
dd795d6a; `bun install` done). Rules: never commit, push, stash, reset or
switch branches; never touch the index; no dev servers or relays (keep ports
3000/3001/7777 free); no public relays; no agents; no GitHub posts; no
`api:update` (root API stays 608 names; if a change seems to need a root
export, stop and report); no dependency changes; no `.github/`; do NOT edit
`docs/architecture/*` (read the item details from
`/home/exedev/cc-docs3/docs/architecture/money-path-findings.md`: the
Checklist rows marked "Buyer payment record" and the section "## Buyer
payment record (`order-lifecycle.ts`)"). Batch 32 (PR #84, branch
`known-issues-32`, not yet on main) touched `order-payment-service.ts` and
`payment-actions.ts` lightly; avoid gratuitous edits there to keep the merge
easy.

This is the money path. The goal: every write that can mark an order paid,
or change who may pay it, checks its claim, its state and its evidence.
Every behaviour change needs a test that fails before it (show the
failure); large finite timers, never Infinity. Keep each fix minimal, in the
layer that owns the rule (pure rules in `protocol/checkout/order-lifecycle-rules.ts`,
storage writes in `platform-web/storage-dexie/order-lifecycle.ts`). Don't
weaken any existing guard; when a fix could refuse something legitimate
(e.g. a real payment whose evidence arrives in an unusual order, or
records written by older code), trace the real callers and keep those
working — paid status that the user really earned must never be lost or
blocked, and a payment must never be made twice. If an item turns out to be
already fixed, dead code, or needs an owner decision, say so with evidence
instead of changing it.

## The 13 items (line numbers at dd795d6a)

1. `createOrderLifecycle` resets the record (only tests call it today) —
   `order-lifecycle.ts:82`. Make it refuse to overwrite an existing record
   (or remove it if only tests use it and a safer helper exists).
2. `patchOrderLifecycle` has no guard and no transaction — `:1721`.
3. Claim owner can mark paid with no invoice or secret — `:696`.
4. Wallet-success recovery marks paid with no claim or state check — `:1270`.
5. Conclusive-proof checks accept any non-empty payment secret — `:1340`
   (check the secret against the invoice's payment hash where an invoice is
   known; define what happens when it isn't).
6. External report: buyer's word, unchecked invoice, cancelled orders —
   `:1100`.
7. Proof delivery claim does not check that the order is paid — `:938`.
8. Paid on a matching `zapRequestId` alone — `:803`.
9. Reconcile: missing lease counts as expired; stale claim kept — `:1382`.
10. No stored payment target always reads `snapshot_mismatch` —
    `protocol/checkout/order-lifecycle-rules.ts:323`.
11. Payment target replaced while another tab holds the claim — `:525`.
12. Legacy reconcile: paid without proof, back to payable, receipt dropped —
    `:1590`.
13. Failed payment on a delivered order reads `in_progress` —
    `order-lifecycle-rules.ts:60`.

For each: read the section's detail bullet, trace the real callers, then fix
or explain. If two items share one root cause, fix it once and say which.

## Checks and report

`REPO=/home/exedev/cc-mp35 ~/core-commerce-tools/gate.sh fast`,
`bun run typecheck:tests`, `bun run template:check`,
`bun run conduit:check`, eslint and prettier on touched files. Report per
item: verdict (fixed / already fixed / not reachable / needs decision),
the change, the callers you checked, tests with fail-before output; the
diff stat; check tails; and one line per item for the money-path update
(including anything new to log).
