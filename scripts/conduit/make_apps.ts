// Writes Conduit's two apps in their monorepo form: the template source
// (templates/<id>, without its standalone/ folder), the files both of
// Conduit's apps add (conduit/common: Conduit's legal pages) and Conduit's
// overlay for the app (conduit/<id>) on top, and the paths
// conduit/<id>/.remove lists deleted.
// The overlays hold exactly what makes Conduit's apps differ from the
// templates: the store settings and brand, index.html meta, the vite.config.ts
// about-page metadata, artwork, legal pages, curated seller list and package
// name.
// `bun run conduit:check` compares the result with apps/.
//
// Usage: bun scripts/conduit/make_apps.ts <output directory>
// Writes <output directory>/market and <output directory>/merchant; each must
// be absent or empty. The apps build where apps/ sits today (two levels below
// the repository root): they import ../../packages and ../../scripts.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { listFiles } from "../templates/template_project"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..")

export interface ConduitApp {
  /** The app's folder name in the output (and in apps/ today). */
  name: string
  template: string
  overlay: string
}

/** Files both apps get, laid out as in an app; the app's overlay goes on top. */
export const CONDUIT_COMMON = "conduit/common"

export const CONDUIT_APPS: ConduitApp[] = [
  { name: "market", template: "templates/shop", overlay: "conduit/shop" },
  { name: "merchant", template: "templates/sell", overlay: "conduit/sell" },
]

const REMOVE_LIST = ".remove"

/** The paths conduit/<id>/.remove lists (blank lines and # comments skipped). */
/**
 * The overlay's package.json declares exactly the template's dependencies.
 * Conduit's apps install with the template's modules, so a dependency update
 * must change both files; `conduit:check` and `conduit:build` refuse a pair
 * that differs.
 */
export function overlayDependenciesMatch(app: ConduitApp): boolean {
  const dependencies = (path: string) => {
    const manifest = JSON.parse(readFileSync(join(repo, path), "utf8")) as {
      dependencies?: unknown
      devDependencies?: unknown
    }
    // Key order does not matter: sort each list before comparing.
    const sorted = (list: unknown) =>
      list && typeof list === "object"
        ? Object.fromEntries(
            Object.entries(list as Record<string, unknown>).sort(([a], [b]) =>
              a.localeCompare(b)
            )
          )
        : list
    return JSON.stringify([
      sorted(manifest.dependencies),
      sorted(manifest.devDependencies),
    ])
  }
  return (
    dependencies(`${app.overlay}/package.json`) ===
    dependencies(`${app.template}/package.json`)
  )
}

export function removedPaths(app: ConduitApp): string[] {
  const path = join(repo, app.overlay, REMOVE_LIST)
  if (!existsSync(path)) return []
  return readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
}

/** The app's files: output path -> source file (absolute), in a stable order. */
export function conduitAppFiles(app: ConduitApp): Map<string, string> {
  const files = new Map<string, string>()
  for (const file of listFiles(app.template))
    if (!file.startsWith("standalone/"))
      files.set(file, join(repo, app.template, file))
  for (const file of listFiles(CONDUIT_COMMON))
    files.set(file, join(repo, CONDUIT_COMMON, file))
  for (const file of listFiles(app.overlay))
    if (file !== REMOVE_LIST) files.set(file, join(repo, app.overlay, file))
  for (const file of removedPaths(app)) {
    if (!files.has(file))
      throw new Error(
        `${app.overlay}/${REMOVE_LIST} lists ${file}, which ${app.template} does not have`
      )
    files.delete(file)
  }
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1)))
}

export function makeConduitApps(out: string): void {
  for (const app of CONDUIT_APPS) {
    const target = join(out, app.name)
    if (existsSync(target) && readdirSync(target).length > 0)
      throw new Error(`${target} exists and is not empty`)
    for (const [file, source] of conduitAppFiles(app)) {
      mkdirSync(dirname(join(target, file)), { recursive: true })
      copyFileSync(source, join(target, file))
    }
  }
}

if (import.meta.main) {
  const arg = process.argv[2]
  if (!arg || arg.startsWith("-")) {
    console.error("usage: bun scripts/conduit/make_apps.ts <output directory>")
    process.exit(1)
  }
  const out = resolve(arg)
  makeConduitApps(out)
  for (const app of CONDUIT_APPS)
    console.log(
      `${join(out, app.name)}: ${app.template} + ${CONDUIT_COMMON} + ${app.overlay} (${conduitAppFiles(app).size} files)`
    )
}
