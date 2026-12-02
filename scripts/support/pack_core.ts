// Packs @conduit-markets/core for npm: the published package holds the built
// dist only.
//
// packages/core/package.json is the monorepo form: every `exports` entry maps
// the built file under the "conduit-built" condition (the apps' and
// templates' builds use it, see scripts/vite/core_conditions.ts) and core's
// source under `default`, so the monorepo type-checks, tests and runs its dev
// servers against src without building. The published form (publishedManifest
// below) keeps only the built files: `exports`, `main` and `types` point at
// dist, and nothing names src. Every other field is published as written.
//
// npm's lifecycle applies it (cd packages/core && npm publish --tag next):
//   prepack      builds dist without source maps, saves package.json as
//                package.monorepo.json, writes the published form and copies
//                the repository's LICENSE into the package;
//   postpack     restores package.json and removes the LICENSE copy, except
//                during `npm publish`: npm reads package.json again after
//                packing and sends it to the registry, so the restore waits
//                for postpublish;
//   postpublish  restores.
// A publish that fails after packing (login, one-time password) leaves the
// published form in place: `bun ../../scripts/support/pack_core.ts restore`,
// or the next prepack, puts the monorepo form back.
//
// Bun's own packer (bun pm pack, bun publish) reads package.json before
// prepack runs, so it would pack the monorepo form; prepack refuses to run
// under it. `bun scripts/support/pack_core.ts tarball <dir>` writes the
// tarball with Bun instead (template:check uses it): the same steps around
// `bun pm pack --ignore-scripts`.
import { execFileSync } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
export const CORE_DIR = join(repo, "packages/core")
const MANIFEST = join(CORE_DIR, "package.json")
const SAVED = join(CORE_DIR, "package.monorepo.json")
const LICENSE = join(CORE_DIR, "LICENSE")

type Built = { types: string; default: string }
type MonorepoEntry = { "conduit-built"?: Built; default?: string } | null

/** The published package.json: the monorepo form with only dist in it. */
export function publishedManifest(
  manifest: Record<string, unknown>
): Record<string, unknown> {
  const exports: Record<string, Built | null> = {}
  for (const [subpath, entry] of Object.entries(
    manifest.exports as Record<string, MonorepoEntry>
  )) {
    if (entry === null) {
      exports[subpath] = null
      continue
    }
    const built = entry["conduit-built"]
    if (
      !built?.types.startsWith("./dist/") ||
      !built.default.startsWith("./dist/")
    )
      throw new Error(`exports["${subpath}"] has no built (dist) entry`)
    exports[subpath] = { types: built.types, default: built.default }
  }
  return {
    ...manifest,
    main: exports["."]!.default,
    types: exports["."]!.types,
    exports,
  }
}

function readManifest(): Record<string, unknown> {
  return JSON.parse(readFileSync(MANIFEST, "utf8")) as Record<string, unknown>
}

/** Puts the monorepo form back and removes the LICENSE copy. */
export function restore(): void {
  if (existsSync(SAVED)) renameSync(SAVED, MANIFEST)
  rmSync(LICENSE, { force: true })
}

/** Builds dist without source maps (they would point at src, which is not published). */
function build(): void {
  const run = (args: string[]) =>
    execFileSync("bun", args, { cwd: CORE_DIR, stdio: "inherit" })
  rmSync(join(CORE_DIR, "dist"), { recursive: true, force: true })
  rmSync(join(CORE_DIR, "tsconfig.tsbuildinfo"), { force: true })
  run([
    join(repo, "node_modules/@typescript/native/bin/tsc"),
    "--sourceMap",
    "false",
    "--declarationMap",
    "false",
  ])
  run([join(repo, "scripts/support/finish_core_dist.ts")])
}

/** Builds and writes the published form; restore() undoes it. */
export function prepack(): void {
  restore()
  build()
  const manifest = readManifest()
  writeFileSync(SAVED, readFileSync(MANIFEST))
  writeFileSync(
    MANIFEST,
    `${JSON.stringify(publishedManifest(manifest), null, 2)}\n`
  )
  copyFileSync(join(repo, "LICENSE"), LICENSE)
}

/** Packs core with Bun into `destination`; returns the tarball's path. */
export function packTarball(destination: string): string {
  prepack()
  try {
    const name = execFileSync(
      "bun",
      [
        "pm",
        "pack",
        "--ignore-scripts",
        "--quiet",
        "--destination",
        destination,
      ],
      { cwd: CORE_DIR, encoding: "utf8" }
    )
      .trim()
      .split("\n")
      .pop()!
    return resolve(destination, name)
  } finally {
    restore()
  }
}

if (import.meta.main) {
  const [command, arg] = process.argv.slice(2)
  if (command === "prepack") {
    if (process.env.npm_config_user_agent?.startsWith("bun/")) {
      console.error(
        "pack_core: bun pm pack and bun publish read package.json before prepack, so they would publish the monorepo form. Publish with npm (npm publish --tag next), or write a tarball with: bun ../../scripts/support/pack_core.ts tarball <dir>"
      )
      process.exit(1)
    }
    prepack()
  } else if (command === "postpack") {
    if (process.env.npm_command !== "publish") restore()
  } else if (command === "postpublish" || command === "restore") {
    restore()
  } else if (command === "tarball" && arg) {
    console.log(packTarball(resolve(arg)))
  } else {
    console.error(
      "usage: bun scripts/support/pack_core.ts prepack | postpack | postpublish | restore | tarball <dir>"
    )
    process.exit(1)
  }
}
