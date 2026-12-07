# commerce-demo: a local shop + seller pair for a UI/UX designer

Build a new project in `/home/exedev/commerce-demo` (it does not exist yet;
create it). It will become the public GitHub repository
`Conduit-BTC/commerce-demo`; I create the repository and commit, you never
run git commands that write (no init, add, commit, push) and no GitHub
posts. No agents. No public relays, ever: everything runs against the local
relay on `ws://127.0.0.1:7777`. Don't kill processes you didn't start; stop
every server you start before you finish (no `pkill -f`). Ports 7777, 3000
and 3001 must be free when you finish.

## Who it's for

A UI/UX designer working in their own repository (this one), not in
`core-commerce`. They need: clone, one setup command, one command that
starts the buyer shop on http://localhost:3000 and the seller app on
http://localhost:3001 in mock mode (no money moves) against a local relay,
and a demo store already filled: a seller with a sample product (with a
shipping option, so checkout works), plus a buyer key to sign in with.

## Owner decisions

- Local only for now (no hosted deployment).
- Demo keys are **generated per machine** on first setup and kept out of
  git (`.gitignore`); nothing key-like is committed. Each machine gets its
  own demo store.
- Public repo: MIT, like the templates. No Conduit branding (the templates
  are neutral; keep them neutral), no personal data, no secrets.

## Source

Generate both apps from the core-commerce templates on main:
`/home/exedev/github/conduit/core-commerce-analysis/core-commerce` (read
only; don't change anything there):

```sh
bun scripts/templates/create_shop.ts /home/exedev/commerce-demo/shop
bun scripts/templates/create_sell.ts /home/exedev/commerce-demo/seller
```

Each is a standalone project that installs `@conduit-markets/core@0.1.0`
from npm (published; its `bunfig.toml` exempts that package from
`minimumReleaseAge`). Read each generated `README.md` and `AGENTS.md`,
especially "Try it without real money", mock mode, `VITE_E2E_RELAY_URL`,
`bun run relay` (`scripts/local-relay.ts`), `bun run sample-product`, and
the `app` values the shop and seller must share. Shop dev port is 3000,
seller 3001 (their vite configs). Template builds need Node 20+ or Bun; this
machine's /usr/bin/node is 18, so put this shim first on PATH when you run
vite through node: `/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/node-shim`.

## Build

1. **Root `package.json`** (private, no dependencies) with scripts:
   - `setup`: install both apps (`bun install` in each; their lockfiles are
     committed and frozen installs must work), write `.env.mock.local` in
     each with `VITE_E2E_RELAY_URL=ws://127.0.0.1:7777`, and create the demo
     keys if missing (`.demo/keys.json`: seller and buyer secret keys, made
     with nostr-tools' `generateSecretKey`; mode 600; gitignored). Idempotent.
   - `dev`: start the local relay, the shop (`dev:mock`, 3000) and the
     seller (`dev:mock`, 3001) together, with prefixed output, and stop all
     three on Ctrl-C or if one exits. A small Bun script, no new
     dependencies. Refuse to start if a port is busy, with a clear message.
   - `demo:seed`: with the relay running, publish the demo store to the
     local relay only (hard-code the loopback URL; refuse anything else):
     the seller's profile (kind 0, a demo name), a shipping option /
     policy and one or two sample products that reference it, signed with
     the demo seller key; then print the URLs and the two `nsec` sign-in
     keys (buyer and seller) with a one-line "demo only, never real
     money". Build the events with `@conduit-markets/core`'s own exported
     builders where they exist (look in the installed package's
     `dist/index.d.ts`: shipping policy / shipping option and product event
     drafts), so they are exactly what the seller app writes; fall back to
     hand-written tags only where no builder is exported, and say which.
     If the seller app needs more before a buyer can order (a private
     inbox, payment settings), read the docs and code to find out: either
     seed it too or tell the designer the one step to do in the seller app.
     Re-running seeds the same store (replaceable events) rather than
     piling up copies.
   - `demo:reset`: stop nothing, just delete the local relay data and the
     demo keys (with a clear message), so the next setup + seed starts over.
   Put the scripts in `scripts/` at the root. They need nostr-tools and
   core: import them from one app's installed `node_modules` (e.g. run the
   seed with `--cwd seller`, or resolve from `seller/node_modules`) rather
   than adding a root install; pick the simplest that works and explain.
2. **`.gitignore`**: node_modules, dist, `.local-relay`, `.demo`,
   `.env*.local`, the usual.
3. **`README.md`** (root), short and plain, for a designer:
   - What this is (a shop and its seller app, test mode, nothing real).
   - Prerequisites: Bun 1.3.5 or newer (install line), git.
   - Quick start: clone, `bun run setup`, `bun run dev`, in a second
     terminal `bun run demo:seed`, open 3000 and 3001, sign in with the
     printed keys; try an order end to end in mock mode (what to click, in
     a few steps, verified by you).
   - Where the design lives: theme and brand settings (`shop.config.ts`,
     `sell.config.ts` brand/theme), Tailwind config, the shared UI kit
     (`src/ui` in each app), pages (`src/routes`), and that each app's
     `AGENTS.md` has the full guide. Point out that the two apps each have
     their own copy of the UI kit.
   - Rules: test keys only, never real money, never a public relay;
     `demo:reset` to start over.
   - Updating core later: `bun add @conduit-markets/core@<version>` in each
     app.
   - A section **"Set it up with Claude Code"** containing a ready-to-paste
     prompt that clones the repo, checks Bun, runs setup, starts dev in
     the background, seeds, verifies both pages respond and the sample
     product appears in the shop, and reports the URLs and keys. Keep it
     short and safe (local relay only, no real keys, no publishing).
   - License: MIT (add a `LICENSE` file with the MIT text, copyright
     "Conduit-BTC contributors").
4. Keep the generated apps as generated, except where the demo truly needs
   a change (say what and why).

## Verify (required)

From a clean state: `bun run setup`, `bun run dev` (background), `bun run
demo:seed`, then prove with a headless browser (Playwright is installed in
`/home/exedev/github/conduit/core-commerce-analysis/core-commerce/node_modules`;
`~/core-commerce-tools/order-run/step.ts` and its `steps/` show how we
drive the apps, read-only) that: the shop on 3000 lists the sample product
and its page shows a price and shipping; signing in with the buyer key
works; an order can be placed in mock mode and the seller app on 3001,
signed in with the seller key, shows it. Also `bun run check` (typecheck +
build) in each app. Then stop everything, `demo:reset`, and confirm setup
+ seed works again from scratch. Confirm `git status`-style: list every file
that would be committed (no keys, no .env.*.local, no relay data,
no node_modules/dist).

## Report

The file tree (top two levels), what each root script does, how the seed
builds its events (which core exports), anything the seller must do by
hand, the verification results with evidence, any change to the generated
apps, and anything that surprised you.
