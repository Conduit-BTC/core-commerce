// Checks the shop template end to end: builds core, generates the project
// into a temporary directory outside the repository, installs it, typechecks
// and builds it, and fails on any forbidden reference in the project's own
// files, the vendored core or the built bundle, and on any visible Conduit
// branding in the project's files or the vendored core (the brand scan:
// BRAND_ALLOWED in create_shop.ts lists the code names it lets through).
//
// Usage: bun run template:check [--keep]
// --keep leaves the generated project in place (its path is printed).
// Installing needs the npm registry for package metadata the local bun cache
// does not hold; packages already in the cache are not downloaded again.
import { execFileSync } from "node:child_process"
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  findBrandMentions,
  findForbidden,
  findVendorEscapes,
} from "./create_shop"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const keep = process.argv.includes("--keep")
const temp = mkdtempSync(join(tmpdir(), "conduit-shop-check-"))
const project = join(temp, "shop")

function step(name: string, command: string, args: string[], cwd: string) {
  console.log(`\n== ${name}: ${command} ${args.join(" ")}`)
  try {
    execFileSync(command, args, { cwd, stdio: "inherit" })
  } catch {
    console.error(`\ntemplate:check failed at "${name}". Project: ${project}`)
    process.exit(1)
  }
}

function bundleHits(dist: string): string[] {
  const hits: string[] = []
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) visit(path)
      else if (/\.(js|css|html)$/.test(entry.name)) {
        const text = readFileSync(path, "utf8")
        for (const pattern of [
          "packages/core",
          "packages/ui",
          "@conduit/ui",
          "workspace:",
        ])
          if (text.includes(pattern))
            hits.push(`${path.slice(project.length + 1)}: ${pattern}`)
      }
    }
  }
  visit(dist)
  return hits
}

step("build core", "bun", ["run", "--filter", "@conduit/core", "build"], repo)
step(
  "generate",
  "bun",
  [join(repo, "scripts/templates/create_shop.ts"), project],
  repo
)
copyFileSync(join(project, ".env.example"), join(project, ".env"))
step("install", "bun", ["install", "--prefer-offline"], project)
step("typecheck", "bun", ["run", "typecheck"], project)
step("build", "bun", ["run", "build"], project)

const hits = [
  ...findForbidden(project),
  ...findVendorEscapes(project),
  ...bundleHits(join(project, "dist")),
]
if (hits.length) {
  console.error(`\nForbidden references:\n  ${hits.join("\n  ")}`)
  console.error(`template:check failed. Project: ${project}`)
  process.exit(1)
}
const brand = findBrandMentions(project)
if (brand.length) {
  console.error(
    `\nConduit branding (${brand.length} lines):\n  ${brand.join("\n  ")}`
  )
  console.error(`template:check failed. Project: ${project}`)
  process.exit(1)
}
console.log(
  "\nNo forbidden references in the project, vendored core or bundle, and no Conduit branding."
)
if (keep) console.log(`template:check passed. Project kept at ${project}`)
else {
  rmSync(temp, { recursive: true, force: true })
  console.log("template:check passed.")
}
