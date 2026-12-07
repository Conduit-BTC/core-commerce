# Batch 34: infrastructure and the last small fixes (final known-issues batch)

Work in `/home/exedev/cc-ki34` (branch `known-issues-34`, from main at
38131e52, which has #83–#87; `bun install` done). Rules: never commit,
push, stash, reset or switch branches; never touch the index; no dev
servers or relays (keep ports 3000/3001/7777 free); no public relays; no
agents; no GitHub posts; no `api:update` (608; if needed, stop and report);
no new dependencies; never install system packages (no apt, no global
npm); no `.github/` (except item 1 if a CI check must learn about the
lockfile — say so and keep it minimal); do NOT edit `docs/architecture/*`.
PR #88 (`known-issues-33`, not yet merged) touches the shop/sell order
screens, cart, tips, config npub parsing: avoid those areas.
Note: this VM now has Node 18 at /usr/bin/node; the template build needs
Node ≥ 20 or Bun. For any template build/check, put a shim first on PATH:
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/node-shim`
(a `node` → bun symlink).

Item details: `/home/exedev/github/conduit/core-commerce-analysis/core-commerce/docs/architecture/known-issues.md`
and `decisions-log.md` (2026-12-02), and `money-path-findings.md`.
Every behaviour change needs a test that fails before it (show it); large
finite timers, never Infinity.

## Items

1. **D15: generated projects ship with a lockfile.** `scripts/templates/`
   (`create_shop.ts`, `create_sell.ts`, `template_project.ts`,
   `check_template.ts`). A generated shop or seller app must install exactly
   what CI tested: emit a `bun.lock` for the generated project (derived
   from the repo's lockfile for the packages the template uses, or produced
   by a frozen, offline-safe step) and make `template:check` install with
   `--frozen-lockfile`. Respect bunfig `minimumReleaseAge`. Explain the
   approach and how it keeps working when the templates later depend on the
   published `@conduit/core` from npm.
2. **D16: remove Conduit's project names from the deployment profiles**
   (`deploy/pages-profiles.json` and whatever reads it). Nothing in this
   repo may name Conduit's live Cloudflare projects; keep the file's shape
   for a store's own profiles (empty or a neutral example) and keep any
   checks passing.
3. **Devin #82: pruning margin.** With more than 500 protected profiles
   outside the newest 5,000, pruning leaves the cache above its trigger, so
   every new profile reopens the order inbox. Compute the cut after the
   protected set so a prune always ends below the trigger (or stops
   re-triggering until the cache grows by the margin again).
   (`platform-web/storage-dexie/profile-repository.ts`.)
4. **Owner decision B: check the per-line shipping split.** When an order is
   read, re-run the deterministic shipping allocation for each quote group
   and refuse a split that differs (10/40 vs 34/16 with the same total).
   Batch 37 pinned the current behaviour in
   `tests/order-shipping-quote-wire.test.ts` or
   `tests/checkout-shipping-policy-pricing.test.ts`: flip that pin.
   Orders written by the real checkout must still parse (test it).
5. **Owner decision C: the losing tab in a payment-automation race stays
   quiet.** Batch 37 pinned it in `tests/merchant-payment-automation-tabs.test.ts`:
   the losing tab shows "Private message is already staged; retry the saved
   delivery". Treat that case as confirmed by the other tab (count it,
   no error) without ever sending a second paid update. Flip the pin.
6. **Devin #75: the signer prompt shows while checkout still reads the
   seller's profile.** `placeCheckoutOrder`
   (`engine/shop/checkout-session/place-order.ts`) enters signing before
   order first's profile lookup; with a buyer inbox already known,
   `getCheckoutSendStatus` (`templates/shop/src/lib/checkout-steps.ts`) can
   ask for approval while the profile read runs. Do the lookup first, then
   signing, so the prompt only appears once checkout is ready. Keep the 9 s
   cap (`BEST_EFFORT_LOOKUP_MS`).
7. **Devin #75: inbox age clocks.** `waitForSellerInbox` measures age from
   when checkout cached the result, `resolveInboxDeclaration`
   (`engine/messaging/private-message-routing.ts`) from the relay
   observation; a send can then wait on a fresh read without showing
   "Finding the seller's inbox…". Use one clock (the observation time) for
   both, so the status shows whenever the send waits.

## Checks and report

`REPO=/home/exedev/cc-ki34 ~/core-commerce-tools/gate.sh fast`,
`bun run typecheck:tests`, `PATH=<shim>:$PATH bun run template:check`,
`bun run conduit:check`, eslint and prettier on touched files. Report per
item: change, files, tests with fail-before; diff stat; check tails; one
line per item for the known-issues update.
