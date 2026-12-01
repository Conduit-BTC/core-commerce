// Checks the template projects end to end: builds core once, then for each
// template generates the project into a temporary directory outside the
// repository, installs it, typechecks and builds it, and fails on any
// forbidden reference in the project's own files, the vendored core or the
// built bundle, and on any visible Conduit branding in the project's files,
// the vendored core or the built bundle (the brand scan: BRAND_ALLOWED in
// template_project.ts lists the code names it lets through).
//
// Usage: bun scripts/templates/check_template.ts [shop] [sell] [--keep]
// No template named: all of them (`bun run template:check`).
// --keep leaves the generated projects in place (their paths are printed).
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
  BRAND_ALLOWED,
  findBrandMentions,
  findForbidden,
  findVendorEscapes,
  TEMPLATES,
} from "./template_project"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const args = process.argv.slice(2)
const keep = args.includes("--keep")
const names = args.filter((arg) => arg !== "--keep")
for (const name of names)
  if (!TEMPLATES[name]) {
    console.error(
      `template:check: unknown template "${name}" (known: ${Object.keys(TEMPLATES).join(", ")})`
    )
    process.exit(1)
  }
const specs = (names.length ? names : Object.keys(TEMPLATES)).map(
  (name) => TEMPLATES[name]!
)
const temp = mkdtempSync(join(tmpdir(), "conduit-template-check-"))

function step(
  name: string,
  command: string,
  args: string[],
  cwd: string,
  project: string
) {
  console.log(`\n== ${name}: ${command} ${args.join(" ")}`)
  try {
    execFileSync(command, args, { cwd, stdio: "inherit" })
  } catch {
    console.error(`\ntemplate:check failed at "${name}". Project: ${project}`)
    process.exit(1)
  }
}

function bundleFiles(dist: string): string[] {
  const files: string[] = []
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) visit(path)
      else if (/\.(js|css|html)$/.test(entry.name)) files.push(path)
    }
  }
  visit(dist)
  return files
}

function bundleHits(project: string): string[] {
  const hits: string[] = []
  for (const path of bundleFiles(join(project, "dist"))) {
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
  return hits
}

/**
 * The brand scan over the built bundle: minified files are one long line, so
 * each hit is the text around the match.
 */
function bundleBrandHits(project: string): string[] {
  const hits: string[] = []
  for (const path of bundleFiles(join(project, "dist"))) {
    let rest = readFileSync(path, "utf8")
    for (const [pattern] of BRAND_ALLOWED) rest = rest.replace(pattern, "")
    for (const match of rest.matchAll(/conduit/gi))
      hits.push(
        `${path.slice(project.length + 1)}: ...${rest
          .slice(Math.max(0, match.index - 60), match.index + 60)
          .replace(/\s+/g, " ")}...`
      )
  }
  return hits
}

step(
  "build core",
  "bun",
  ["run", "--filter", "@conduit/core", "build"],
  repo,
  "(none yet)"
)
const projects: string[] = []
for (const spec of specs) {
  const project = join(temp, spec.id)
  projects.push(project)
  console.log(`\n==== ${spec.title} (${spec.source} + ${spec.standalone})`)
  step(
    "generate",
    "bun",
    [join(repo, `scripts/templates/create_${spec.id}.ts`), project],
    repo,
    project
  )
  copyFileSync(join(project, ".env.example"), join(project, ".env"))
  step("install", "bun", ["install", "--prefer-offline"], project, project)
  step("typecheck", "bun", ["run", "typecheck"], project, project)
  step("build", "bun", ["run", "build"], project, project)

  const hits = [
    ...findForbidden(project),
    ...findVendorEscapes(project),
    ...bundleHits(project),
  ]
  if (hits.length) {
    console.error(`\nForbidden references:\n  ${hits.join("\n  ")}`)
    console.error(`template:check failed. Project: ${project}`)
    process.exit(1)
  }
  const brand = [...findBrandMentions(project), ...bundleBrandHits(project)]
  if (brand.length) {
    console.error(
      `\nConduit branding (${brand.length} lines):\n  ${brand.join("\n  ")}`
    )
    console.error(`template:check failed. Project: ${project}`)
    process.exit(1)
  }
  console.log(
    `\n${spec.title}: no forbidden references in the project, vendored core or bundle, and no Conduit branding in any of them.`
  )
}
if (keep)
  console.log(
    `template:check passed. Projects kept at:\n  ${projects.join("\n  ")}`
  )
else {
  rmSync(temp, { recursive: true, force: true })
  console.log("template:check passed.")
}
