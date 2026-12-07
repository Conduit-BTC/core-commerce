# Known issues, batch 2: verify the open list, fix the ones that matter

Work in `/home/exedev/cc-ki2` (git worktree, branch `known-issues-2`, cut from
`known-issues-1` at `647dfe01`: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batch 1's fixes are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never spawn agents; never run
`api:update` (list root names you add or remove and why; I decide); never
download packages or change dependencies. `docs/architecture/` is mine: read
`known-issues.md` but do not edit it.

## Part 1: status of every open entry

`docs/architecture/known-issues.md` has grown since 2026-11-23 across many
refactor steps; some entries are fixed, stale (the code they name is gone) or
duplicates. For **every bullet that is not already marked "Fixed" or "Gone"
or "Resolved"**, decide from the current code: `open` (still true, cite
file:line), `fixed` (cite what fixed it), `gone` (code removed), or
`duplicate` (of which). Do not spend long per entry; cite evidence.

## Part 2: fix a batch

Pick from the `open` ones, in this priority, and fix up to about 8 (fewer if
they are big; stop at a clean point):

1. money, stock, order correctness and safety (e.g. "Retry acceptance
   publication runs outside the order action lock", `canMerchantIssueOrderInvoice`
   ignoring `invoiceSent`, a failed listing publish during acceptance being
   swallowed, refreshes of query keys nothing uses);
2. wallet behaviour users hit (from the 2026-11-24 run: NWC relay disconnects
   shown raw as "No Promise in Promise.any was resolved" and the wallet stuck
   "Unavailable" until refresh; an unrecognised NWC error code for an empty
   wallet shown as an unclear payment; the buyer app sending 2-3 wallet
   requests on each visit to cart, checkout or orders);
3. wrong or misleading wording users see (e.g. the merchant wallet card
   "Used for spending at checkout"; every invoice error shown as the generic
   message; the accepted-inventory notice shown on the next order; the
   product form saying an image URL must be https only once one is typed).

Rules: this touches order and payment paths. Keep every guard; change no rule
about what counts as paid, accepted, shipped or what stock does unless the
entry is exactly that bug, and then say so explicitly. A test per fix in the
repo's existing style, with fail-before evidence (reverse, run, see it fail,
restore). Where a "Pinned" test asserts today's buggy behaviour, change that
case and say so. Do not touch the curated seller list (held for the owner).
If an entry needs a product decision, describe the options instead of
guessing.

## Checks (in `/home/exedev/cc-ki2`)

```
REPO=/home/exedev/cc-ki2 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 310; api 608 unless you list changes.

## Report

Part 1 as a list grouped by status (entry quote, short, + evidence). Part 2
per fix: cause (file:line), change (files, line counts), what the user now
sees, test + fail-before; root API changes; check tails; anything unsure; the
next 5 `open` entries you would fix after these.
