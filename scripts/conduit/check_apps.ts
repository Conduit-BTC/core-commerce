// Checks Conduit's overlays (conduit/common, conduit/shop, conduit/sell)
// against the template sources scripts/conduit/make_apps.ts applies them to:
// - every overlay file differs from the template's file of the same path, or
//   is new (the overlay holds only what makes Conduit's apps differ);
// - every path an overlay's .remove list names exists in the template;
// - each overlay's package.json declares exactly its template's dependencies
//   (a dependency update must change both);
// - the apps can be written (make_apps runs without error).
// With --against <dir>, the written apps are also compared byte for byte with
// <dir>/market and <dir>/merchant, e.g. apps/ from the apps-archive branch:
//   git archive apps-archive apps | tar -x -C /tmp/archive
//   bun scripts/conduit/check_apps.ts --against /tmp/archive/apps
// Conduit's apps equalled that archive when the templates became the source
// (2026-11-25); they change with the templates from then on.
//
// Usage: bun scripts/conduit/check_apps.ts [--against <dir>]
//        (`bun run conduit:check`)
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { listFiles, walk } from "../templates/template_project"
import {
  CONDUIT_APPS,
  CONDUIT_COMMON,
  makeConduitApps,
  overlayDependenciesMatch,
  removedPaths,
} from "./make_apps"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const againstIndex = process.argv.indexOf("--against")
const against =
  againstIndex >= 0 ? resolve(process.argv[againstIndex + 1] ?? "") : null
const out = mkdtempSync(join(tmpdir(), "conduit-apps-check-"))
const problems: string[] = []
try {
  makeConduitApps(out)
  for (const app of CONDUIT_APPS) {
    const template = new Set(listFiles(app.template))
    for (const overlay of [CONDUIT_COMMON, app.overlay])
      for (const file of listFiles(overlay)) {
        if (file === ".remove") continue
        if (
          template.has(file) &&
          readFileSync(join(repo, overlay, file)).equals(
            readFileSync(join(repo, app.template, file))
          )
        )
          problems.push(`${overlay}/${file}: same as ${app.template}/${file}`)
      }
    if (!overlayDependenciesMatch(app))
      problems.push(
        `${app.overlay}/package.json: dependencies differ from ${app.template}/package.json`
      )
    for (const path of removedPaths(app))
      if (!template.has(path))
        problems.push(
          `${app.overlay}/.remove: ${path} is not in ${app.template}`
        )
    const actualRoot = join(out, app.name)
    const actual = new Set(walk(actualRoot))
    if (against) {
      const expectedRoot = join(against, app.name)
      const expected = new Set(walk(expectedRoot))
      for (const file of expected)
        if (!actual.has(file)) problems.push(`${app.name}/${file}: missing`)
      for (const file of actual)
        if (!expected.has(file))
          problems.push(`${app.name}/${file}: not in ${expectedRoot}`)
        else if (
          !readFileSync(join(actualRoot, file)).equals(
            readFileSync(join(expectedRoot, file))
          )
        )
          problems.push(`${app.name}/${file}: differs`)
    }
    console.log(
      `${app.template} + ${CONDUIT_COMMON} + ${app.overlay} -> ${app.name}: ${actual.size} files` +
        (against ? `, compared with ${join(against, app.name)}` : "")
    )
  }
} finally {
  rmSync(out, { recursive: true, force: true })
}
if (problems.length) {
  console.error(`conduit:check failed:\n  ${problems.join("\n  ")}`)
  process.exit(1)
}
console.log(
  "conduit:check passed: Conduit's apps are the templates plus conduit/."
)
