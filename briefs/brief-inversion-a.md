# Inversion, step A: the templates become the source

Work in `/home/exedev/cc-inv` (git worktree, branch `inversion`, cut from
`main` at `dd3d156c`, `bun install` done). Never touch other checkouts. You
never commit, push, stash, reset or switch branches; never start dev servers
or relays (builds, tests, generating projects into scratch dirs outside the
repo are fine); never spawn agents; never run `api:update`; never download
packages (installs from the local cache, as `template:check` does, are fine).
`docs/architecture/` is mine: do not edit it. Root `README.md`: leave it, I
update it.

## Goal (owner, 2026-11-24 and 2026-11-25)

End state: `@conduit/core` is the library; `templates/shop` and
`templates/sell` are the vibe-coding starters **and the source of the screens**;
Conduit's own shop and seller app become "template + Conduit settings and
branding"; `apps/` leaves `main` (archived on a branch; I handle branches).
Today it is the other way round: `scripts/templates/template_project.ts`
generates a standalone project from `apps/market` / `apps/merchant`, the kit
`packages/ui/src` and the built core, with `templates/<id>` as an overlay on
top (read its header comment and the `SHOP` / `SELL` specs first).

This step (A) makes the templates the source and proves nothing changed.
`apps/` stays in the tree in this step (I remove it in step B after review),
but by the end nothing may depend on it except the Conduit proof (below).

## Build

1. **Template sources.** `templates/shop` and `templates/sell` become full,
   generic app sources that build inside the monorepo, exactly as the apps do
   today (same `@conduit/core` and `@conduit/ui` workspace imports, same Vite
   aliases, same dev modes): the app's files with the current overlay applied
   (generic settings, `index.html`, neutral icons, placeholder legal routes,
   empty curated list, AGENTS.md, README.md, `.env.example`, ...). Files
   whose monorepo form and standalone form differ (today the overlay's
   `package.json`, `tsconfig.json`, `vite.config.ts`, `tailwind.config.js`,
   `.gitignore` if relevant) keep their monorepo form at the template root and
   their standalone form in `templates/<id>/standalone/`, which the generator
   copies on top. Monorepo package names `@conduit/template-shop` and
   `@conduit/template-sell` (private); add `templates/*` to the root
   workspaces. Dev ports stay: shop 3000, seller app 3001 (the code pairs
   them). Keep the monorepo-only files the generator leaves out today
   (`src/test-fixtures/`, `vite.ui.config.ts`, the `.env.mainnet|prod-relays|
   production` modes) in the template sources if anything in the repo still
   needs them (browser tests, workbench, CI profiles), still left out of the
   generated project; drop any that only made sense for Conduit's apps and
   say which.
2. **Generator from the templates.** `template_project.ts` reads the app from
   `templates/<id>` (minus `standalone/` and the left-out paths) instead of
   `apps/*`, applies the same transforms (kit copy and import rewrite, local
   relay script, vendored built core), then `standalone/` on top. Update its
   header comment and the specs. **Proof:** generate both projects with the
   current `main` generator (from a clean checkout of `dd3d156c`, e.g. `git
   worktree add` into a scratch dir outside the repo is NOT allowed for you:
   instead use `git archive dd3d156c | tar -x -C <scratch>` to get the old
   tree, run its generator there after building its core) and with yours;
   `diff -r` must be empty for both (if a difference is unavoidable, list
   each file and why).
3. **Conduit overlay + proof.** `conduit/shop/` and `conduit/sell/` hold
   exactly what makes Conduit's apps differ from the template sources
   (Conduit's `shop.config.ts` / `sell.config.ts` values, `index.html` meta,
   `vite.config.ts` head, artwork, legal routes, curated seller list, package
   name, dev modes, anything else; compute it by diffing, do not guess). A
   script `scripts/conduit/make_apps.ts <outDir>` writes Conduit's two apps
   (monorepo form) as template source + overlay (and can delete files the
   template has that Conduit's app does not, listed in the overlay, e.g. a
   `conduit/shop/.remove` list). **Proof:** its output equals today's
   `apps/market` and `apps/merchant` byte for byte (`diff -r`, tracked files
   only); add `bun run conduit:check` that does this comparison against
   `apps/` while it exists (I will change it in step B). The Conduit overlay
   must not leak into the templates: `bun run template:check`'s brand scan
   must still pass.
4. **Everything points at the templates.** Root scripts (`dev*`, `build*`,
   `typecheck`, `lint`, `test:browser`, workbench `dev:ui|build:ui|
   preview:ui`), `tests/` (every `apps/market|merchant` path: 22 files incl.
   `tests/browser/*`), `scripts/` (`support/configure_core.ts`,
   `generate-merchant-places.ts`, ...), `deploy/pages-profiles.json`,
   `.github/workflows/ci.yml`, CODEOWNERS paths (`apps/*/...` lines: add the
   matching `templates/*/...` lines, keep the apps lines until step B),
   `eslint.config.js`, dependency-cruiser / boundaries / api / relay /
   telemetry checks' path lists, `.github/dependabot.yml` directories if any.
   Name the scripts by template: `dev:shop`, `dev:sell`, their `:mock`,
   `:mainnet`, `:prod-relays` variants (drop the `dev:market*` /
   `dev:merchant*` names). Tests that check **Conduit's** app settings
   (`tests/store-identity.test.ts` "the apps keep Conduit's values" style)
   must read them from `conduit/` (the overlay), and template-default tests
   from `templates/`. The deployment profiles (`build:production`,
   `build:preview`, `verify_deployment_artifacts.ts`) are Conduit's: keep
   them working against the template sources for now and list what in them
   is Conduit-specific (I decide in step B where they go).
5. **Nothing else changes.** No behaviour change in core or the screens.
   Root API stays 608, boundaries not above 310.

## Checks (in `/home/exedev/cc-inv`)

```
REPO=/home/exedev/cc-inv /home/exedev/core-commerce-tools/gate.sh full
bun run template:check
bun run conduit:check
bunx eslint <touched code files>; bunx prettier --check <touched files>
git grep -n "apps/market\|apps/merchant" -- . ':!apps' ':!docs/architecture'   # report what is left and why
```

The gate type-checks `templates/shop` and `templates/sell` once they have a
`src/` and a `tsconfig.json` (and `apps/*` while present). `gate.sh full`
also builds (production, preview) and runs the browser tests.

## Report

Layout after the change (tree of `templates/shop` top level, `standalone/`,
`conduit/`), the generator diff summary and the byte-identical proof
commands and results for both templates, the Conduit overlay file list and
the `conduit:check` proof, every path re-pointed (grouped), scripts renamed,
what is Conduit-specific in the deployment profiles, the remaining
`apps/` references and why, gate/template:check/conduit:check tails, anything
unsure.
