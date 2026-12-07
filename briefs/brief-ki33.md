# Batch 33: shop and seller experience (owner decisions of 2026-12-02)

Work in `/home/exedev/cc-ki33` (branch `known-issues-33`, from main at
dd795d6a; `bun install` done). Rules: never commit, push, stash, reset or
switch branches; never touch the index; no dev servers or relays (keep ports
3000/3001/7777 free); no public relays; no agents; no GitHub posts; no
`api:update` (608; if a change seems to need a root export, stop and
report); no dependency changes; no `.github/`; do NOT edit
`docs/architecture/*`. Item details: `/home/exedev/cc-docs3/docs/architecture/known-issues.md`
(rows starting "Decided:", and the "## After batches 27-31 (2026-12-02)"
section) and `decisions-log.md` (2026-12-02 rows). Screens live in
`templates/shop` and `templates/sell`; `conduit/` apps are the templates
plus an overlay; run `bun run conduit:check` and keep any overlay in sync
with the existing scripts. Wording: plain, short, consistent with nearby
copy.

Open PRs not yet on main: #84 (`known-issues-32`: seller invoice panel and
D1 notice in `templates/sell/src/routes/orders.tsx`,
`templates/sell/src/lib/order-action-view.ts`; shop `orders.tsx` unclear
notice), #85, #86 (`money-path-36`: order view header/labels), #87 (tests).
Before finishing, make a scratch detached worktree OUTSIDE cc-ki33 at
`origin/main`, merge `origin/known-issues-32 origin/money-path-35
origin/money-path-36 origin/money-path-37` with `--no-verify` (local only,
never pushed), apply your diff (`git -C /home/exedev/cc-ki33 diff | git
apply`, plus new files), run the gate there, report conflicts or failures,
then `git worktree remove --force` it.

Every behaviour change needs a test that fails before it (show it). Large
finite timers, never Infinity.

## Items

1. **D8:** when Retry on an unsent order finds none of its saved relays
   usable ("Nothing was sent…"), show "Contact the seller, or discard this
   unsent order and order again." with a **Discard** button. Discard is
   allowed only for an order no relay ever accepted (nothing sent, nothing
   paid): it removes the unsent order and its staged delivery so the same
   cart can be ordered again (the "A saved order must be continued in
   Orders…" block lifts). Ask for confirmation. Never offer it for an order
   any relay accepted or any payment touched.
   (`engine/runtime/order-relay-delivery.ts`, shop Orders.)
2. **D9:** a one-line notice in the cart when a cart line was set aside as
   unreadable: "One item couldn't be loaded and was set aside." (plural
   form for more). The set-aside data stays kept.
3. **D10:** the empty shop page ("No product listings found yet.") says
   where to add sellers (the curated list file, in one plain sentence, e.g.
   "Add sellers' keys to src/data/market-merchants.json to show their
   products." — check the real path and the AGENTS guide), and the curated
   list accepts `npub` keys as well as hex (normalised to hex once; invalid
   entries reported clearly at build or load, not silently dropped).
4. **D11:** the tip dialog ("Help us build a more open market.") and the
   seller's completed-order panel ("Glad you fulfilled this order? Support
   the project.") use neutral wording, or the store's own tip message
   (`tips.message`) when set.
5. **D12:** say in the shop settings guide (`templates/shop/AGENTS.md` or
   wherever tips/guest checkout are documented) that tips are open to
   visitors who aren't signed in even when guest checkout is off.
6. **Decision C (money path, display only):** the seller's invoice form
   warns when the amount differs from the order total: e.g. "This differs
   from the order total (4,300 sats). The buyer's app will refuse an invoice
   for a different amount." The seller may still send it. Find where the
   buyer's app refuses (`deriveMerchantInvoiceAction` / `lifecycle.totalMsats`)
   and make the warning's statement true.
7. **Devin #75 (🟡):** after a seller renames an item,
   `getCartCommerceFingerprint` still blocks checkout once the buyer has
   reviewed the new title, because the product page refreshes the cart line
   only when adding a unit; at the stock limit the buyer must remove and
   re-add. Make reviewing the updated listing refresh the cart line's
   snapshot even at the stock limit (or from the cart's own review prompt),
   without changing the quantity. Test the stock-limit case.

## Checks and report

`REPO=/home/exedev/cc-ki33 ~/core-commerce-tools/gate.sh fast`,
`bun run typecheck:tests`, `bun run template:check`,
`bun run conduit:check`, eslint and prettier on touched files. Report per
item: change, files, tests with fail-before; the merged-scratch result;
diff stat; check tails; one line per item for the known-issues update.
