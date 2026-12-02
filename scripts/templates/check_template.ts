// Checks the template projects end to end: packs core once (the npm package,
// built, as `npm publish` would ship it: scripts/support/pack_core.ts), then
// for each template generates the project into a temporary directory outside
// the repository, installs it with core from that tarball, typechecks and
// builds it, and fails on any forbidden reference in the project's own files,
// the installed core or the built bundle, and on any visible Conduit branding
// in the project's files, the installed core or the built bundle (the brand
// scan: BRAND_ALLOWED in template_project.ts lists the code names it lets
// through; the default relay, TEMPLATE_DEFAULT_RELAY, only in the config file
// and the bundle; none of Conduit's other hosts and keys, CONDUIT_VALUES,
// anywhere).
//
// A generated project depends on "@conduit-markets/core" at packages/core's
// version, from the npm registry. The check installs the packed tarball in
// its place (only here: the project's files are put back before the scans),
// so it tests the core in this working tree, before and after that version
// is published. The project installs from the lockfile it is generated with
// (templates/<id>/standalone/bun.lock): the install may change core's own
// entry (registry or tarball) and nothing else, so a new project installs
// exactly what this check built.
//
// Usage: bun scripts/templates/check_template.ts [shop] [sell] [--keep]
//          [--update-lock]
// No template named: all of them (`bun run template:check`).
// --keep leaves the generated projects in place (their paths are printed).
// --update-lock (`bun run template:lock`) first writes each template's
// lockfile: the repository's bun.lock, so every package the template shares
// with the repository keeps the version the repository tested, reduced to
// the generated project by `bun install --lockfile-only`. A package the
// project resolves anew (a range the repository's lockfile does not satisfy,
// or one the repository pins with an override) gets a version at least
// minimumReleaseAge old (the project's bunfig.toml; core is excluded, so a
// just-published core locks at once). Core is locked from the registry when
// its version is published there; until then from the packed tarball
// (file:./core-<version>.tgz), and `bun run template:lock` must run again
// once that version is published. Then the check runs.
// Installing needs the npm registry for package metadata the local bun cache
// does not hold; packages already in the cache are not downloaded again.
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { packTarball } from "../support/pack_core"
import {
  BRAND_ALLOWED,
  CONDUIT_VALUES,
  CORE_PACKAGE,
  TEMPLATE_DEFAULT_RELAY,
  findBrandMentions,
  findCoreEscapes,
  findForbidden,
  LOCKFILE,
  TEMPLATES,
} from "./template_project"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const args = process.argv.slice(2)
const keep = args.includes("--keep")
const updateLock = args.includes("--update-lock")
const names = args.filter((arg) => arg !== "--keep" && arg !== "--update-lock")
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
      "@conduit-markets/ui",
      "@conduit/",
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
    // The bundle inlines the config file, and with it the default relay.
    for (const [pattern] of [...BRAND_ALLOWED, TEMPLATE_DEFAULT_RELAY])
      rest = rest.replace(pattern, "")
    for (const value of CONDUIT_VALUES)
      if (rest.includes(value))
        hits.push(`${path.slice(project.length + 1)}: ${value}`)
    for (const match of rest.matchAll(/conduit/gi))
      hits.push(
        `${path.slice(project.length + 1)}: ...${rest
          .slice(Math.max(0, match.index - 60), match.index + 60)
          .replace(/\s+/g, " ")}...`
      )
  }
  return hits
}

type Lockfile = {
  workspaces: Record<string, { dependencies?: Record<string, string> }>
  packages: Record<string, unknown>
}

/** bun.lock is JSON with trailing commas. */
function parseLock(text: string): Lockfile {
  return JSON.parse(text.replace(/,(\s*[}\]])/g, "$1")) as Lockfile
}

/** The lockfile without core's own entries (its spec and its package). */
function withoutCore(lock: Lockfile): Lockfile {
  const copy = structuredClone(lock)
  delete copy.workspaces[""]?.dependencies?.[CORE_PACKAGE]
  delete copy.packages[CORE_PACKAGE]
  return copy
}

/**
 * Runs `bun install <args>` in the project with core from the packed tarball
 * instead of the registry (copied in as core-<version>.tgz), then puts the
 * project's package.json back and removes the tarball copy.
 */
function installWithCoreTarball(
  project: string,
  tarball: string,
  args: string[]
): void {
  const manifestPath = join(project, "package.json")
  const manifestText = readFileSync(manifestPath, "utf8")
  const manifest = JSON.parse(manifestText) as {
    dependencies: Record<string, string>
  }
  // Bun caches a file: tarball by its path, and the version is the same on
  // every run, so the check's install names the copy by its contents: it
  // always installs the core just packed, never a cached earlier one. The
  // lock refresh keeps the plain name the committed lockfile records.
  const version = manifest.dependencies[CORE_PACKAGE]
  const local = args.includes("--lockfile-only")
    ? `core-${version}.tgz`
    : `core-${version}-${createHash("sha256").update(readFileSync(tarball)).digest("hex").slice(0, 12)}.tgz`
  copyFileSync(tarball, join(project, local))
  manifest.dependencies[CORE_PACKAGE] = `file:./${local}`
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  try {
    step(
      "install (core from the packed tarball)",
      "bun",
      ["install", ...args],
      project,
      project
    )
  } finally {
    writeFileSync(manifestPath, manifestText)
    rmSync(join(project, local), { force: true })
  }
}

console.log("\n== pack core: bun scripts/support/pack_core.ts tarball")
const coreTarball = packTarball(temp)
console.log(`Packed ${coreTarball}`)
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
  const lockfile = join(project, LOCKFILE)
  if (updateLock) {
    // The repository's lockfile, its root named as the project.
    const rootName = JSON.parse(
      readFileSync(join(repo, "package.json"), "utf8")
    ).name as string
    writeFileSync(
      lockfile,
      readFileSync(join(repo, LOCKFILE), "utf8").replace(
        `"name": ${JSON.stringify(rootName)}`,
        `"name": ${JSON.stringify(spec.packageName)}`
      )
    )
    const seed = readFileSync(lockfile, "utf8")
    console.log(
      "\n== lock: bun install --lockfile-only (core from the registry)"
    )
    try {
      execFileSync("bun", ["install", "--lockfile-only"], {
        cwd: project,
        stdio: "pipe",
      })
      console.log(`Locked ${CORE_PACKAGE} from the registry.`)
    } catch (error) {
      const output = String((error as { stderr?: unknown }).stderr ?? "")
      console.log(
        `${CORE_PACKAGE} could not be locked from the registry (not published yet?):\n  ${output.trim().split("\n").slice(-3).join("\n  ")}\nLocking it from the packed tarball; run \`bun run template:lock\` again once it is published.`
      )
      writeFileSync(lockfile, seed)
      installWithCoreTarball(project, coreTarball, ["--lockfile-only"])
    }
    copyFileSync(lockfile, join(repo, spec.standalone, LOCKFILE))
    console.log(`Wrote ${spec.standalone}/${LOCKFILE}`)
  } else if (!existsSync(lockfile)) {
    console.error(
      `\ntemplate:check failed: ${spec.standalone}/${LOCKFILE} is missing. Run: bun run template:lock`
    )
    process.exit(1)
  }
  // The install may only change core's entries: anything else means the
  // lockfile no longer matches the project.
  const locked = readFileSync(lockfile, "utf8")
  installWithCoreTarball(project, coreTarball, ["--prefer-offline"])
  const changed =
    JSON.stringify(withoutCore(parseLock(readFileSync(lockfile, "utf8")))) !==
    JSON.stringify(withoutCore(parseLock(locked)))
  writeFileSync(lockfile, locked)
  if (changed) {
    console.error(
      `\ntemplate:check failed: installing changed ${spec.standalone}/${LOCKFILE} beyond core's entry. Run: bun run template:lock`
    )
    process.exit(1)
  }
  const installedCore = join(project, "node_modules", CORE_PACKAGE)
  step("typecheck", "bun", ["run", "typecheck"], project, project)
  step("build", "bun", ["run", "build"], project, project)

  const hits = [
    ...findForbidden(project),
    ...findCoreEscapes(installedCore),
    ...bundleHits(project),
  ]
  if (hits.length) {
    console.error(`\nForbidden references:\n  ${hits.join("\n  ")}`)
    console.error(`template:check failed. Project: ${project}`)
    process.exit(1)
  }
  const brand = [
    ...findBrandMentions(project, spec.configFile),
    // Core's code, not its package metadata (repository links, license).
    ...findBrandMentions(join(installedCore, "dist")).map(
      (hit) => `node_modules/${CORE_PACKAGE}/dist/${hit}`
    ),
    ...bundleBrandHits(project),
  ]
  if (brand.length) {
    console.error(
      `\nConduit branding (${brand.length} lines):\n  ${brand.join("\n  ")}`
    )
    console.error(`template:check failed. Project: ${project}`)
    process.exit(1)
  }
  console.log(
    `\n${spec.title}: no forbidden references in the project, installed core or bundle, and no Conduit branding in any of them.`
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
