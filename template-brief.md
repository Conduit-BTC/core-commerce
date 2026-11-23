# Brief for the shop template sub-task (written 2026-11-23, not yet carried out)

The sub-task was started and stopped before it changed anything. Paths under the scratchpad (`S`) are specific to the VM it was written on.

You are doing one sub-task of a restructure of the repo at /home/exedev/github/conduit/core-commerce-analysis/core-commerce (branch `restructure`, working tree clean). The main session reviews your work and commits it. Do not commit, push, stash, reset or switch branches; do not spawn other agents; do not edit files under `docs/` (read them freely). Never publish anything to a public Nostr relay or any outside service; no wallet connection strings or keys in any file.

`S` is the scratchpad: /tmp/claude-1000/-home-exedev-github-conduit-core-commerce-analysis-core-commerce/f00d5dc8-5d9e-4143-84c8-93a84df6262a/scratchpad . Put generated projects and scratch work under `$S/template/`, never inside the repo.

## Background

This repo holds a Nostr commerce system: `packages/core` (the commerce library: protocol rules, order and payment workflows, storage, relays, React hooks), `packages/ui` (a component kit), `apps/market` (the buyer storefront) and `apps/merchant` (the seller dashboard). The owner's goal, in their words: "make a template like the mkstack so that users can vibe code apps like apps/market". mkstack is a project template with an `AGENTS.md` that a coding assistant follows; a person who does not know the internals asks an assistant for changes and gets a working app.

Read first: `docs/architecture/blueprint.md` (the sections "Templates and the assistant contract" and "The default relay is a required setting"), `docs/architecture/handoff.md`, and the "Logic out of `ui` and the apps" section of `docs/architecture/plan.md` (what lives where today and why).

Where things stand, which shapes what a template can be right now:
- Core's public surface is curated: `packages/core/src/index.ts` exports exactly the 763 names the apps and ui use, plus nine subpaths in `packages/core/package.json`. Core builds to `packages/core/dist` (`bun run --filter @conduit/core build`), and each exports entry has a built variant under the condition `conduit-built`. App builds already consume that built variant (see `apps/market/vite.config.ts`).
- Core takes settings from the app: `apps/market/src/env.ts` calls `configureConduitApp({ ...environment, settings })`. The settings (`ConduitSettingsInput` in `packages/core/src/config.ts`) are `app.name`, `catalog.defaultSource`, `catalog.curatedMerchantPubkeys`, `checkout.flows`, `checkout.guest.enabled`, `checkout.guest.requirePhone`, `tips.enabled`. The default relay (`VITE_DEFAULT_RELAY_URL`) is required.
- The storefront's screens are still large: the checkout and orders routes hold their logic inside the screen components. The template therefore ships those screens as they are. That is a known limit; say so plainly in the template's documentation and do not try to restructure them.

## What to build

A shop template that is **generated from the buyer app**, so that the repo does not carry a second copy of 45,000 lines:

1. **A settings file for the buyer app**: `apps/market/shop.config.ts`, the one file a storefront owner edits. It default-exports a `ConduitSettingsInput` with every key written out at today's value and a short comment per key (plain language: what it does, the allowed values, what changes for a buyer). `apps/market/src/env.ts` passes it as `settings`. The curated merchant list stays in its JSON file and is referenced from the settings file. With this change the app must behave exactly as before (same resolved config).

2. **Template files** under `templates/shop/` in the repo (only the files that are specific to the template, not a copy of the app): `AGENTS.md`, `README.md`, `.env.example`, and whatever standalone `package.json`, `tsconfig.json`, `vite.config.ts` and similar the generated project needs in place of the monorepo versions.

3. **A generator**: `scripts/templates/create_shop.ts <output directory>` that produces a standalone project:
   - the buyer app's source (`apps/market`), with its `shop.config.ts`;
   - the component kit copied in (for example to `src/ui/`), with `@conduit/ui` imports rewritten to it, because a template carries its own components so that its look can be changed freely. Leave out what the storefront does not use if that is easy to determine reliably; otherwise copy the kit whole;
   - core as a **built package only**: a folder such as `vendor/conduit-core/` holding `dist` and a `package.json` whose exports point at `dist` (no `src`, no `private`, the same nine subpaths and the root, with types), installed through a `file:` dependency. The generated project must not contain or reference core's TypeScript source, the monorepo's `scripts/`, workspace protocol dependencies, or tsconfig path aliases into `packages/`;
   - the template files from step 2;
   - test fixtures, browser-test harness files and anything that only the monorepo's CI uses are left out; say what you left out.
   The generator fails with a clear message if core has not been built, and never writes inside the repo. It should be deterministic (same input, same output) and print a short summary of what it wrote.
   The monorepo's Vite config for the app imports build helpers from `scripts/vite/` (build info, contributors list, theme bootstrap, About-page metadata). Decide per helper whether the template needs it; a helper that the app cannot run without is copied into the generated project, the rest are dropped with whatever small adjustment the app needs to build without them. Core's `build-info.ts` reads `import.meta.env.VITE_*` values; make sure the generated project's build defines what is needed or that the absent values degrade as they do today when unset.

4. **A check**: a root script `template:check` (in the root `package.json`) that builds core, generates the project into a temporary directory outside the repo, installs it, typechecks it and builds it, and fails if any step fails or if the generated project contains a forbidden reference (the list in step 3). Do not add it to the existing CI gate scripts; it is run on demand. If installing needs network access that this machine does not have, find out what is possible (for example bun's offline cache, since the monorepo's dependencies are already installed) and tell me exactly what the check can and cannot do here.

5. **`AGENTS.md`** (the generated project's root): the instructions a coding assistant follows. Write it from what is actually in the code, not from the blueprint's wishes; every hook, function, setting and file it names must exist in the generated project or in core's public surface. It needs:
   - what the project is, how to run it (`.env`, the required default relay, mock mode against a local relay for trying things without real money), how to build and check it;
   - the map: which folders hold what, the settings file and every setting with its effect, where branding lives (name, logo, colours, theme, the About and legal pages, document titles);
   - recipes, each tested by you at least to the point of a successful typecheck and build in a generated project: rename and rebrand the store; restrict the catalog to a curated list of sellers; turn guest checkout off; offer only one checkout flow; turn tips off; add a new page with a route; change the product card or the home page layout; add a custom product feed using the core hooks that exist for reading products (name the real hooks and say honestly what they can and cannot do);
   - the rules: what must not be done and why (no direct relay, database or wallet calls from screens: use core's hooks and functions; never mark an order paid or change payment, order or stock logic; do not edit `vendor/` or `node_modules`; do not publish test orders or products to public relays: use mock mode and a local relay; secrets never in the repo). Be specific about the checkout and orders screens: they contain payment logic inline, so an assistant may change their text and layout but must not touch the handlers and conditions that decide what is sent or paid, and say which parts those are in terms a reader can find (function names);
   - how to verify a change: the commands, and a short manual buying scenario against a local relay in mock mode.
   Keep it accurate and compact; an assistant reads all of it every session.

## Verification you must do and report

- The repo's own checks still pass after your repo changes: `$S/gate.sh full` (typecheck x4, lint, 546 unit tests, cycles, relay, telemetry, api, boundaries, three builds, 9 browser tests). `api` must report "unchanged" (you are not changing core's surface; if you find you need a name that is not public, stop and tell me rather than adding it).
- `bun run template:check` passes, or you tell me precisely which step cannot run here and what you verified instead.
- In a generated project: typecheck and build succeed; the built bundle contains no trace of having read core source (for example search the generated project for `packages/core`, `workspace:`, `@conduit/ui`); with `app.name` changed to another name in `shop.config.ts` the rebuilt bundle shows the new name in interface text; with `checkout.flows: ["pay_now"]` and with `guest.enabled: false` it still typechecks and builds. Start the generated project's dev server in mock mode against a local relay only if you can do so without leaving anything running afterwards (`RELAY_DATA_DIR=<dir under $S> bun scripts/dev/relay_bun.ts` listens on 127.0.0.1:7777; mock mode is `vite --mode mock` with `VITE_E2E_RELAY_URL=ws://127.0.0.1:7777`); loading the home page and one product page in headless Chromium (Playwright is installed in the repo) with no page errors is enough. The main session runs the full order scenario afterwards.
- prettier and eslint clean on every repo file you touched.

## Report

1. Repo files added or changed, with a line count each, and the generated project's layout and size (files, lines, how much is app, copied kit, vendor).
2. What the generator drops, rewrites and copies, and each decision about the Vite helpers and build info.
3. The check results above, with exact commands and last lines.
4. `AGENTS.md`: which recipes you tested and how; anything in it you could not verify.
5. Limits: what a person or assistant cannot do with this template today without changing core or the big screens, stated plainly.
6. Anything that looked wrong along the way.
