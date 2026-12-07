# Batch 28: restructure leftovers, shop and checkout behaviour

Work in `/home/exedev/cc-ki28` (git worktree, branch `known-issues-28`, cut
from `known-issues-27` at 202dff8e = main + batch 27, PR #74; `bun install`
done). You never commit, push, stash, reset or switch branches; never start
dev servers or relays (tests and builds are fine; keep ports 3000, 3001,
7777 free); never contact public relays; never spawn agents; never post to
GitHub; never run `api:update` (root API stays at 608); never download
packages or change dependencies; never touch `.github/`. Do not edit
`docs/architecture/known-issues.md` or `decisions-log.md` (PR #73 changes
them): list the lines you would add in the report. `templates/*/AGENTS.md`
you may edit if a rule changes.

Keep every guard. Change no rule about what counts as paid, accepted or
shipped, or what stock does. A test per behaviour fix with fail-before
evidence (reverse, run, see it fail, restore). "Pinned" scenario cases
change only when the item is exactly that behaviour; say so. Read each
item's bullet in `docs/architecture/known-issues.md` first (find it by the
row name) and confirm it is still true. Stop at a clean point past ~1,500
changed lines and report what is left.

## Items

1. **Home page "Products couldn't be loaded" on a healthy local relay.**
   Reproduced today on both setups (order runs, first shop step `b1`: a
   signed-in buyer who follows nobody, empty curated list, local relay
   healthy): `templates/shop/src/routes/products/index.tsx` ~695 shows the
   `degraded_empty` warning instead of `complete_empty` ("No product
   listings found yet."). Find why the products query is marked degraded
   when nothing failed (an empty source, an unreachable public relay under
   relay isolation, a follow list that is simply absent, ...) and fix the
   classification so an empty healthy read is `complete_empty`; a real
   failure must still show the warning. Test both.
2. **A title-only listing change passes checkout authorization**
   (`cart-model.ts` ~602 fingerprint has no title). Include the title in
   the commerce fingerprint (a changed title then reads as "changed", as a
   price change does) unless the bullet gives a reason not to; test.
3. **Referral source must be the registrable domain itself**
   (`checkout-attribution.ts` ~21) and **`tldts` update forgets saved
   referrals from suffix domains** (same check): accept a subdomain by
   reducing it to its registrable domain, and keep a referral saved by the
   older build readable. Test `store.softr.app`-style cases and the old
   saved value.
4. **Order first and pay now record different Lightning addresses**: use
   one rule (the address read at the same point) for both; test.
5. **Checkout "shipping" and "payment" steps render the same**: make the
   step indicator / headings distinguish them as the bullet describes.
6. **Checkout waits up to about 9 s for the inbox lookup** (owner's ruling
   2026-12-01): keep the 9-second limit, show "Finding the seller's inbox…"
   while it waits, and start the lookup when checkout opens (reuse the
   cached result; no extra relay load beyond one lookup per seller per
   cache period). Test: the message shows during a held lookup; the lookup
   starts on open.
7. **Cart storage failure keeps the tab in memory until reload**: retry
   storage (on the next write or on visibility/focus) and move back to the
   stored cart when it works, without losing lines; test.
8. **No pinned test for the evidence wait or the fresh-profile check**: add
   the scenario tests the bullet asks for (pure test addition).

## Checks (in `/home/exedev/cc-ki28`)

```
REPO=/home/exedev/cc-ki28 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 299; api 608.

## Report

Per item: still true? cause (file:line), change (files, line counts), what
the user sees, test and fail-before, pinned cases changed. The known-issues
lines you would add. Check tails. Anything unsure or left.
