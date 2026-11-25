// Checks that Conduit's apps, as scripts/conduit/make_apps.ts writes them
// (template source + conduit/ overlay), equal apps/market and apps/merchant
// byte for byte (their tracked and new, not ignored, files), and that the
// overlay holds only differences: no overlay file equal to the template's.
//
// Usage: bun scripts/conduit/check_apps.ts (`bun run conduit:check`)
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { listFiles, walk } from "../templates/template_project"
import { CONDUIT_APPS, makeConduitApps } from "./make_apps"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const out = mkdtempSync(join(tmpdir(), "conduit-apps-check-"))
const problems: string[] = []
try {
  makeConduitApps(out)
  for (const app of CONDUIT_APPS) {
    const expectedRoot = join(repo, "apps", app.name)
    const actualRoot = join(out, app.name)
    const expected = new Set(listFiles(`apps/${app.name}`))
    const actual = new Set(walk(actualRoot))
    for (const file of expected)
      if (!actual.has(file)) problems.push(`apps/${app.name}/${file}: missing`)
    for (const file of actual)
      if (!expected.has(file))
        problems.push(`apps/${app.name}/${file}: not in apps/${app.name}`)
      else if (
        !readFileSync(join(actualRoot, file)).equals(
          readFileSync(join(expectedRoot, file))
        )
      )
        problems.push(`apps/${app.name}/${file}: differs`)
    const template = new Set(listFiles(app.template))
    for (const file of listFiles(app.overlay))
      if (
        template.has(file) &&
        readFileSync(join(repo, app.overlay, file)).equals(
          readFileSync(join(repo, app.template, file))
        )
      )
        problems.push(`${app.overlay}/${file}: same as ${app.template}/${file}`)
    console.log(
      `${app.template} + ${app.overlay} -> apps/${app.name}: ${actual.size} files compared`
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
