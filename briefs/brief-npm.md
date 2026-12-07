# Packaging: @conduit-markets/core 0.1.0, usable by the templates (no publish)

Work in `/home/exedev/cc-npm-package` (branch `npm-package`, based on
`config-c3` = main + C2 (#94) + C3 (#95); `bun install` done; Bun 1.3.5 is
installed, the version CI uses). Rules: never commit, push, stash, reset or
switch branches; never touch the index; **never run `npm publish` or `bun
publish` without `--dry-run`**, never `npm login`/`npm adduser`, never
change npm config or tokens; no dev servers or relays; no public relays; no
agents; no GitHub posts; no new dependencies; never install system
packages; `.github/` only for the template-check workflow if it must pack
core first (minimal, say so); don't edit `docs/architecture/*`. For
template builds put this shim first on PATH:
`/tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad/node-shim`.
**A parallel agent** in `/home/exedev/cc-config-c5` works inside
`packages/core/src/config*.ts`, a new `protocol/limits.ts`, a config doc
script and `docs/CONFIGURATION.md`; leave those files' contents alone except
for mechanical import renames.

## Owner decisions
- npm scope `@conduit-markets` (the owner's npm org); package
  `@conduit-markets/core`, version **0.1.0**, to be published by the owner
  under the dist-tag **next**. License **MIT** (root `LICENSE`; the Conduit
  name and logos are excluded per `TRADEMARKS.md` — keep that note).
- `@conduit-markets/ui` is NOT published for 0.1.0; it stays copied into the
  generated templates (as `packages/ui/src` → `src/ui` today).
- Supported runtime: Bun ≥ 1.3.5 or Node ≥ 20 (the template build tool,
  rolldown, needs Node 20+; Node 18 fails with "node:util does not provide
  styleText").

## Do
1. **Rename the workspace packages** `@conduit/core` → `@conduit-markets/core`
   and `@conduit/ui` → `@conduit-markets/ui` everywhere: package.json names
   and dependencies, every import specifier (including subpaths like
   `@conduit/core/config`, `@conduit/core/react/useWallets`), tsconfig
   paths, vite/tailwind configs, scripts, tests, docs that name the package
   (README, AGENTS.md, templates' docs), the API snapshot entry-point names,
   the template generator's rewrite rules and forbidden-text list
   (`scripts/templates/template_project.ts`: it forbids `@conduit/` in
   generated projects today — the generated projects must now depend on and
   import `@conduit-markets/core`, and keep forbidding anything else
   Conduit-specific). Do it mechanically (one script, reviewed diff), then
   `bun install` to refresh `bun.lock` (no version changes).
   Keep `@conduit/` nowhere except history/changelog text.
2. **Publishable manifest** for `packages/core/package.json`: drop
   `private`, `version` 0.1.0, `description`, `license: "MIT"`,
   `repository` (`git+https://github.com/Conduit-BTC/core-commerce.git`,
   `directory: packages/core`), `homepage`, `bugs`, `keywords`,
   `type: module`, `sideEffects` (check: the config singleton and any
   module-level registration must keep working — say what you chose and
   why), `engines` (`node >=20`, `bun >=1.3.5`), `files` (`dist`, README,
   LICENSE), `publishConfig: { access: "public", tag: "next" }`, and
   `exports` that point at `dist` for consumers (the current
   `conduit-built` condition / `src` default is for the monorepo: design it
   so the monorepo still type-checks and tests against `src` while the
   published package resolves only `dist` — e.g. publish-time manifest
   rewrite in a `prepack` script, or `publishConfig.exports`; explain).
   Keep `peerDependencies` (react, @tanstack/react-query) correct and
   optional where they are only needed by `react/` subpaths. Add a short
   `packages/core/README.md` (install, `configure(defineConduitConfig(...))`
   in a few lines, link to the repo docs and `docs/CONFIGURATION.md`, MIT).
   Copy `LICENSE` into the package at pack time if needed.
3. **Templates depend on the package.** The generator today vendors
   `packages/core/dist` as `vendor/conduit-core` with a `file:` dependency.
   Change generated projects to depend on `"@conduit-markets/core": "0.1.0"`
   from the registry. Until it is published, `template:check` (and CI's
   template check) must test the same thing by packing core
   (`bun pm pack` or `npm pack` → tarball) and installing that tarball in
   the generated project (e.g. an override/`file:` to the tarball only in
   the check, never in what the generator writes for users). Update the
   templates' standalone `package.json`, the committed
   `templates/*/standalone/bun.lock` (D15: `bun run template:lock`; the
   registry entry for an unpublished package can't be locked — design the
   lock refresh so it works before and after publishing, e.g. the lock is
   refreshed with the tarball now and re-locked against the registry right
   after publish; explain), and `minimumReleaseAge`: generated projects
   must be able to install a just-published `@conduit-markets/core`
   (`minimumReleaseAgeExcludes` for that one package). Keep `template:check`
   passing locally.
4. **Dry run.** `cd packages/core && npm publish --dry-run --tag next`
   (and `bun pm pack --dry-run` or `npm pack --dry-run`): report the file
   list, package size, and confirm no `src/`, tests, maps (unless intended),
   secrets, `.env*`, or Conduit overlay files are included, and that the
   tarball's `package.json` has the published exports. Install the packed
   tarball into a scratch project outside the repo (in the scratchpad) with
   Bun and import `@conduit-markets/core` and `@conduit-markets/core/config`
   to prove it resolves and `defineConduitConfig` runs (no network beyond
   the local tarball install; dependencies come from the bun cache — if the
   install needs the registry, that's fine, no new packages are introduced).
5. **Release notes** `packages/core/CHANGELOG.md` with a 0.1.0 entry (short:
   what it is, pre-release, config settings exist, link to docs).

## Checks and report
`REPO=/home/exedev/cc-npm-package ~/core-commerce-tools/gate.sh fast`,
`bun run typecheck:tests`, `PATH=<shim>:$PATH bun run template:check`,
`bun run conduit:check`, `bun run conduit:build` (with the shim; delete
`apps/` after), eslint/prettier, `bun run api:check`. Report: the rename
(how, how many files, anything left), the manifest and why each choice,
the template dependency and lockfile approach, the dry-run file list and
size, the scratch-install proof, the exact publish command for the owner
(and the post-publish re-lock step), diff stat, check tails.
