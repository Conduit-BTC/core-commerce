# Known issues, batch 18: undelivered inbox list, pay-now-only wording, checkout tests

Work in `/home/exedev/cc-ki18` (git worktree, branch `known-issues-18`, cut from
`known-issues-17` at its head: templates are the source of the screens
(`templates/shop` = shop/buyer app, `templates/sell` = seller app), `conduit/`
is Conduit's overlay, `apps/` is gone; batches 1-17 are in; `bun install`
done). You never commit, push, stash, reset or switch branches; never start dev
servers or relays (tests and builds are fine); never contact public relays;
never spawn agents; never run `api:update` (list root names you add or remove
and why; I decide); never download packages or change dependencies; never
touch `.github/`. `docs/architecture/` is mine: read `known-issues.md`
("Status review (2026-11-26)" at the top, then the checkout screen, settings
and export, and automatic inbox sections) but do not edit it.

Keep every guard; change no rule about what counts as paid, accepted,
shipped or what stock does. A test per behaviour fix with fail-before
evidence (reverse, run, see it fail, restore); pure removals need no new test.
"Pinned" means a case in a `*.scenario.test.ts` asserts today's behaviour:
change a pinned case only when the item is exactly that behaviour, and say
so. If an item needs a product decision, describe the options instead of
guessing. Stop at a clean point if an item is much bigger than expected. Each
item first: confirm it is still true at this head.

Background: batch 17 put Network mutations and the private inbox setup under
one Web Lock per account (`withAccountMutationLock`,
`publishAccountNetworkMutationHoldingLock` in `account-network-mutation.ts`;
`private-inbox-setup.ts`). Read `git show 68308dc2 -- packages/core/src/engine/account/`
first.

## Items (in this order)

1. **Inbox setup signs a new list while an earlier one is still
   undelivered**: the lookup only sees relays, not the locally staged list,
   so with relays down every later setup (same tab or after a reload) signs
   again. In the setup's locked run, read the mutation snapshot first; if an
   inbox list is pending, treat it as present (never sign again) and try to
   deliver its exact stored bytes with a holding-lock retry variant
   (`retryAccountNetworkMutation` never signs; the lock is not re-entrant).
   A failed retry leaves it pending and the setup reports it as not yet
   delivered (whatever outcome the callers already handle; checkout keeps
   going after its relay time limit as today). Test: relays down, two
   setups, one signature; then relays up, the next setup delivers the same
   bytes. Fail-before.
2. **Pay-now-only wording** (settings and export steps; checkout screen):
   with `checkout.flows` set to pay now only, text still says "zap out" where
   it does not apply, and `withoutOrderFirstHint`
   (`templates/shop/src/routes/checkout.tsx` ~123-137) removes the "send the
   order first" sentences by matching their exact wording. Replace it with a
   structured message: the reason and the fallback separately (core's pay-now
   errors pass a fallback kind; the screen's own messages return
   `{ text, fallback }`); one renderer adds the fallback sentence only when
   order first is offered, otherwise "This order can't be paid at checkout"
   (`checkoutFlowBlockingMessage`'s wording). Name the action from the
   selected target ("zap out" for a wallet/WebLN, "pay the invoice" for a
   manual invoice or a guest) instead of a hard-coded "Zap out". Places
   found last batch: checkout.tsx ~115, ~764-765, ~833-843, ~1512, ~1640-1641,
   ~1683, ~1820; `pay-now.ts` ~172, 193, 194, 220, 282, 287;
   `CheckoutMerchantPaymentNotice.tsx` ~31-35 is already structured. Keep
   every message's meaning for the default (both flows) config; tests for
   both configs. If this grows past ~400 changed lines, stop at a clean point
   and report.
3. **The checkout link import (`useCheckoutIntentImport`, in core) has no
   test**: add tests for its main paths (a valid link imports once; an
   invalid or tampered link is refused with its message; a repeat of the same
   link does not import twice), using the hook test helper
   `packages/core/tests/support/render-hook.ts`. If a test finds a bug, fix it
   only if small and say so.
4. **`validateCheckoutDetails` repeats the screen's live field check**
   (`liveShippingErrors` in `useCheckoutOffer`): make one the source of the
   other, without changing which messages appear when.

## Checks (in `/home/exedev/cc-ki18`)

```
REPO=/home/exedev/cc-ki18 /home/exedev/core-commerce-tools/gate.sh fast
bun run typecheck:tests
bun run template:check
bun run conduit:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green; boundaries not above 307; api 608 unless you list changes.

## Report

Per item: still true? cause (file:line), change (files, line counts), what
the user now sees (if anything), test + fail-before, pinned cases changed;
root API changes; check tails; anything unsure; the next 5 open entries you
would fix after these.
