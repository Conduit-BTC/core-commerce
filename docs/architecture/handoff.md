# Handoff

> **History (2026-12-01).** These notes describe the restructure as it
> stood on 2026-11-24. Since then the templates became the source, the work
> moved to stacked PRs, and everything was merged into `main` on 2026-12-01
> (#68). For the current state read the root `README.md` and the summary at
> the top of `known-issues.md`.

Written 2026-11-22 and last updated 2026-11-24, for a new session picking
this work up on another machine.
Read this first, then `plan.md`, `blueprint.md` and section 7 of
`restructure-map.md`.

## Where things stand

- Repository: `Conduit-BTC/core-commerce` (private; moved from `bitkarrot/core-commerce` on 2026-11-26). Work happens on the branch
  `restructure`. `delete-forward` is the stable copy from before the
  restructure and receives only source-level backports of fixes. `main` is the
  untouched conduit-mono baseline. `rollback-aug21` is reference only.
- Removed for good: Spark wallet, event markets, Quantum Router, Cloudflare
  Workers, live presence, supplier revenue splits, NDK (replaced by
  `nostr-tools`).
- Done on `restructure`: map steps 0 to 5 (whole-file moves, pure files into
  `protocol/`, engine files, the five root splits, record types out of the
  database file). Core now takes its configuration from the app through
  `configure(defineConduitConfig(...))`; each app's `src/env.ts` is the first
  import of its `main.tsx`. A default relay is required.
- Done on `restructure` on 2026-11-23: storage (map step 6). All database
  code in core is in `platform-web/storage-dexie`; the schema restarted at
  version 1 under the database name `conduit-commerce`. See "Storage behind
  repositories" in `plan.md` for what moved how, and what was left.
- Done on `restructure` on 2026-11-23: the rest of core split (map step 7).
  `packages/core/src/legacy/` no longer exists; every file is in a blueprint
  folder. See "The rest of core split" in `plan.md` for how, and what was
  left (the engine still imports relay, storage and config code directly).
  Core is about 104,000 lines in total.
- Done on `restructure` on 2026-11-23: sign-in and the large hooks moved
  into `react/` unchanged; the logic in `packages/ui` and in both apps'
  `lib` and `hooks` folders moved into core unchanged. The apps keep screen
  text, a few rules tangled with screen text, and the hooks that read app
  data or the router.
- Also built: automatic NIP-17 inbox setup (`engine/account/private-inbox-setup.ts`),
  four money-path fixes (see `money-path-findings.md`).

## The goal and the deadline

The owner wants the refactor finished within one week of 2026-11-22, by the
shortest path, with the codebase getting smaller. Trimmed scope for the week:

| In                                                                                                   | Deferred until after                                                                           |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Core fully split into the blueprint folders                                                          |                                                                                                |
| Logic out of `packages/ui` and both apps' `lib` folders                                              |                                                                                                |
| Checkout and orders screens reduced to display code                                                  | Smaller screens (profile, preferences, messages)                                               |
| Database schema reset to version 1, minimal                                                          | Tidying of old readers                                                                         |
| The settings a template needs: branding, relays, catalog source, checkout flows, guest contact, tips | Stock modes, order-of-steps workflows, tuning values                                           |
| Curated exports and a built core consumed inside the repo                                            | Publishing to a registry                                                                       |
| The shop template with `AGENTS.md`                                                                   | The sell template                                                                              |
|                                                                                                      | Tightening "paid", merchant wallet lookup for pay-now invoices, a mock-mode buyer payment path |

## Working rules the owner set

- One track at a time. Do not run agents in parallel.
- Moves and splits only; no rewrites. Do not write new tests before each
  step and do not import tests or code from the other refactor
  (`conduit-refactor`). Each step is gated by the existing checks.
- Make reversible calls without asking and record them in
  `decisions-log.md`.
- Log bugs in `known-issues.md`; do not fix them, unless the restructure
  caused them or a checkpoint run cannot pass without the fix.
- Stop the owner only for critical checks: a change to how money or stock
  behaves, anything irreversible, or a failed checkpoint that cannot be
  resolved.
- Never publish test data to a public relay. Payment and order tests run on a
  local relay only. A deletion event does not erase an event from relays.
- Wallet connection strings are secrets: never in the repo, logs or notes.
- Commit after each verified step and push `restructure`. Never bypass the
  pre-commit hook. End commit messages with the co-author trailer the session
  is told to use.

## Next steps, in order

1. **Storage** (map step 6) — done 2026-11-23. Was: put database access behind repositories in
   `platform-web/storage-dexie` with ports in `engine/ports`; non-money files
   first; then collapse the schema to version 1. Dexie transactions must keep
   their scope when code moves. Before moving on from this step (owner,
   2026-11-23): report plainly to the owner whether every database
   transaction kept its scope, and load both apps in a browser.
2. **Split the rest of core** (map step 7) — done 2026-11-23. Was: the remaining `legacy/` files,
   one file per commit, `commerce.ts` last. This now includes the rules and
   the reconciliation workflow inside the five files that moved whole into
   `storage-dexie` (`order-lifecycle` and the stock files are money and stock
   paths), and giving each workflow that lands in `engine/` its storage port.
3. **Checkpoint: full order run on a local relay** — passed 2026-11-23,
   after the core split. Mock mode, throwaway keys, nothing left the machine.
   The merchant published shipping rates and a product with 5 in stock; the
   buyer ordered 2 (4,300 sats with shipping); the merchant accepted (stock
   went to 3 and the listing was republished), sent the mock invoice,
   confirmed payment by hand, sent tracking and marked delivery; both apps
   show the order complete; a message went each way. Both accounts got
   their private inbox declaration published automatically, which is the
   first time that feature ran in a browser. No page errors. What looked
   wrong is in `known-issues.md`. The step scripts are in
   `~/core-commerce-tools/order-run/` on the VM.
4. **Sign-in and large hooks** (map step 8) — moved 2026-11-23, not
   restructured. The provider and the four hooks are in `react/`, their
   rules in `protocol/` and `platform-web/signers/`, all byte-identical.
   Still open: breaking the provider into a workflow (needs sign-in tests
   first) and the mkstack-style API with an account list and switcher (an
   owner decision; see "Sign-in and the large hooks" in `plan.md`).
5. **Logic out of `ui`** (map step 9) — done 2026-11-23 for everything
   declared at the top level of a file. Logic written inside component
   bodies is still there and belongs to step 8.
6. **App `lib` into core** (map steps 10 and 11) — moved 2026-11-23, not
   merged. See "Logic out of `ui` and the apps" in `plan.md` for what
   stayed in the apps and why. Guest contact is now email required, phone
   optional.
7. **Checkpoint: full order run on a local relay** — passed 2026-11-23,
   after step 6, with the same result as the first run.
8. **Checkout and orders screens** (map steps 13 and 14) — done 2026-11-24
   (`12e3ab5a` to `4af9d4e8`), real-payment run included (see
   "From the real-payment run" in `known-issues.md`). Buyer orders,
   seller orders and checkout are display code over core hooks, with the
   workflows in `engine/shop/order-tracking/`, `engine/merchant/fulfilment/`
   and `engine/shop/checkout-session/`, pinned by 68 scenario tests in
   `tests/*.scenario.test.ts`. Each screen went: design pass, fixtures,
   pure rules to `protocol/`, engine copies with scenario tests (each shown
   to fail under hand-made breaks), the screen switched over (a script
   proved every deleted body equal to its copy), hooks and root curation.
   Order runs passed after every switch, against the built apps and against
   a generated template. See "Checkout and orders screens" in `plan.md`.
9. **Settings, curated exports, built core** (map step 15, trimmed) — done
   2026-11-23. See "Settings, curated exports, built core" in `plan.md`.
10. **Shop template and `AGENTS.md`** — built 2026-11-23 (`0f3f1f31`).
    `bun scripts/templates/create_shop.ts <dir>` generates a standalone
    project from the buyer app with core as a built package;
    `bun run template:check` builds and scans both templates (shared
    generator `scripts/templates/template_project.ts`). Store settings are in
    `apps/market/shop.config.ts`. Orders and new private inboxes use the
    template's default relay since the inbox ruling (`c806a868`).
11. **Owner rulings of 2026-11-23** — done 2026-11-23: one inbox relay with
    an optional second (`c806a868`); the old database deleted on first load
    (`6a85f8cf`); three kinds of payment evidence (`7f0bc1b7`); the
    duplicated logic merged in three batches (`f485041c` identical copies,
    `189ffe0b` and `9825d471` the ones the owner ruled on, `20501883` the
    ones that differ only in detail). Copies whose difference reaches
    payment, publishing or storage are left apart and listed in
    `known-issues.md` under "Copies left apart". `known-issues.md` now
    opens with a triage: 12 items to fix before a template shop takes real
    payments.
12. **Final order run against a generated template** — passed 2026-11-23.
    The buyer side was a shop generated by `create_shop.ts`, installed and
    built standalone in mock mode, its default relay set to an unresolvable
    `.invalid` host and everything sent to a local relay; the seller side
    was the built merchant app. Same result as the earlier runs: stock 5 to
    3, both private inboxes published on the local relay (the first run
    with one inbox relay), the order accepted, invoiced, confirmed, shipped
    and delivered, a message each way, no page errors. The template is
    confirmed working, which unlocks the screens rewrite below.
    `TEMPLATE=1 order-run-all.sh <label>` repeats it.
13. **Template without Conduit branding** — 2026-11-24 (`b4b5857f`). Store
    identity (name, shop and seller-app URLs, client tag, preview and
    staging hosts) is in store settings with neutral core defaults; the
    apps set Conduit's values. The template has its own `shop.config.ts`,
    `index.html` filled from the store name, a neutral logo and placeholder
    legal pages. `template:check` fails on visible Conduit branding. Gate
    753 tests; order runs in dev, built and template modes unchanged.
14. **Seller template and `AGENTS.md`** — built 2026-11-24 (branch
    `sell-template`). `bun scripts/templates/create_sell.ts <dir>` generates
    a standalone seller project from `apps/merchant`; its store settings
    are in `apps/merchant/sell.config.ts` (Conduit's values) and
    `templates/sell/sell.config.ts` (generic). The shop template's output
    is byte-identical to before. A full order ran between a generated shop
    and a generated seller project on a local relay
    (`TEMPLATE=1 SELL_TEMPLATE=1 order-run-all.sh <label>`): same result as
    the apps (stock 5 to 3, every step, messages both ways).

## Checks

From each of `packages/core`, `packages/ui`, `apps/market`, `apps/merchant`:
`bun ../../node_modules/@typescript/native/bin/tsc --noEmit -p . --pretty false`.

From the root: `bun run lint`, `bun test`, `bun run cycles:check`,
`bun run relay:check`, `bun run telemetry:check`, `bun run api:check`,
`bun run boundaries:check`, `bun run build`, `bun run build:production`,
`bun run build:preview`, `bun run test:browser`.

State on 2026-11-24 after the screens, the owner's rulings from the
real-payment run and triage fixes 1 to 9: all green (`gate.sh full`); 741 unit
tests, 9 browser tests, 0 import cycles, 318 layering violations outside
`protocol/` (the to-do list; the rise is the screens' storage and config
reads now counted in core), `protocol/` has no runtime violation. The
package root exports 605 names.

Working tools (checks runner, transaction and declaration fingerprints, the
purity analysis, the route loader, the move checks, the order-run scripts
and the briefs given to sub-tasks) are on the branch `restructure-tools` of
this repository, which holds nothing else. Check it out beside the code
(`git worktree add ~/core-commerce-tools restructure-tools`) and read its
README. Its `memory/` folder holds the session notes to file into the
assistant's memory on a new machine. The tools expect `decls-current.json`
and `tx-current.json` dumped at the last commit; dump them first
(`tools/decls.ts dump`, `tools/tx.ts dump`).

## Running an order by hand

```
RELAY_DATA_DIR=/tmp/relay-data bun scripts/dev/relay_bun.ts        # port 7777
cd apps/merchant && VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 bunx vite --mode mock --port 5301 --host 127.0.0.1
cd apps/market   && VITE_E2E_RELAY_URL=ws://127.0.0.1:7777 bunx vite --mode mock --port 5302 --host 127.0.0.1
```

Use throwaway keys. Mock mode has no buyer payment path yet, so a mock order
moves forward by the merchant confirming payment by hand. For real Lightning
add `VITE_LIGHTNING_NETWORK=mainnet`; that needs wallet connections from the
owner. The earlier Playwright scripts were in a temporary folder and are gone;
they were rewritten on 2026-11-23 as step scripts in the working tools
(`order-run/`; `order-run-all.sh <label>` runs the whole order on a fresh
local relay, and `BUILT=1` runs it against built apps).

## Owner rulings of 2026-11-23

- Checkout and orders screens: ship the template with them as they are. A
  rewrite into workflows in core is a to-do for after the template is
  confirmed working (see "To do after the template" below).
- Logic that both apps brought into core is merged now, not after the
  template.
- The old `conduit` browser database is deleted on first load if present.
- Private inbox: one relay for now (the app's default relay), with the
  ability to add a second.
- The merchant's own wallet confirming that it received an invoice counts as
  paid. With the ruling of 2026-11-22 an order therefore counts as paid in
  three ways (a payment secret that matches the invoice, the merchant's
  wallet reporting the invoice settled, or the merchant's manual
  confirmation), and the order records which.
- The `restructure-tools` branch stays.

## To do after the template

- Done 2026-11-24, including the real-payment run with the owner's coinos
  wallets on a controlled relay: pay now, a failed then successful payment,
  a merchant invoice, a resent invoice, cancel and reopen, shipping and
  completion. Automatic confirmation by the merchant's wallet needed the
  coinos fix; a buyer-side proof resend was not reachable (every proof
  arrived). Rulings and fixes from it are in `decisions-log.md`.

## Where the repo is heading (agreed 2026-11-24)

- `@conduit/core` is the published package: protocol rules, workflows,
  storage, relays, signers, wallets, React hooks and the config it takes.
  Screens, components, styling, `shop.config.ts`, logo, legal pages and the
  curated seller list belong to each shop, not the package.
- Templates are the starters people vibe-code from (like mkstack). Today
  the shop template is generated from `apps/market` with a built core copied
  in as `vendor/conduit-core`; once core is on npm that folder becomes one
  dependency line.
- End state: this repo holds core (also published to npm) and the shop and
  seller templates with their checks. Conduit's own shop and seller app are
  template instances with Conduit's settings; `apps/` is archived on a
  branch.

### Owner's to-do list, in order

1. **Seller template** (required, owner 2026-11-24): done 2026-11-24, see
   step 14.
2. Testing, fixes and security updates (including a repeat of the
   real-payment run and the Dependabot updates once PR #19 is merged).
3. **Invert the template source**, only once the owner confirms everything
   above is correct: make `templates/shop` and `templates/sell` the source,
   rebuild Conduit's deployments as template instances with Conduit
   settings, then archive `apps/market` and `apps/merchant` on a branch.

## Open questions for the owner

- Sign-in: decided 2026-11-24, option (a); built 2026-11-25
  (`packages/core/src/react/login.ts`: `useCurrentUser`, `useLoginActions`
  over `useAuth`; documented in both templates' `AGENTS.md`).
- The other refactor (`conduit-refactor`): stopped by the owner (2026-11-24).
  Its notes are still used as leads for the triage items; its code is not
  adopted.
- npm scope ownership and licence: deferred by the owner (2026-11-24); not
  needed until publishing.
