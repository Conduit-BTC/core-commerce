// Generates a template project: a standalone app made from one of the
// monorepo's apps, with the component kit copied in and core as a built
// package. Shared by the shop template (create_shop.ts, from the buyer app)
// and the seller template (create_sell.ts, from the seller app); check
// both with `bun run template:check`.
//
// What it writes, for a template spec (SHOP, SELL below):
// - the app (tracked and new files), without what the spec's appLeftOut
//   lists: test fixtures, monorepo build files, monorepo-only dotenv modes,
//   Conduit artwork;
// - packages/ui/src as src/ui (and the Tailwind preset beside it), with every
//   @conduit/ui import rewritten to a relative path, without Conduit's legal
//   pages;
// - scripts/dev/relay_bun.ts as scripts/local-relay.ts (the mock-mode relay);
// - packages/core/dist as vendor/conduit-core/dist, without source maps, and
//   a package.json whose exports point at it, installed with a file:
//   dependency;
// - the template's own files (templates/<id>) on top (AGENTS.md, README.md,
//   .env.example, the standalone build files, the store settings,
//   index.html, neutral icons and placeholder legal pages); its package.json
//   gets the spec's package name and the app's and the kit's dependencies.
// The output directory must be outside the repository and absent or empty.
// Core must be built first (bun run --filter @conduit/core build).
import { execFileSync } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const KIT = "packages/ui/src"
const CORE = "packages/core"
const KIT_OUT = "src/ui"
const CORE_OUT = "vendor/conduit-core"
const LOCAL_RELAY = "scripts/dev/relay_bun.ts"

export interface TemplateSpec {
  /** Short name: create_<id>.ts, the check's project folder. */
  id: string
  /** What the project is, in messages and the vendored core's manifest. */
  title: string
  /** The monorepo app the project is made from. */
  app: string
  /** The template's own files, copied on top of the app. */
  overlay: string
  /** The store-settings file; the overlay must provide it (generic values). */
  configFile: string
  /** The generated project's package name. */
  packageName: string
  /** Paths under the app that the generated project does not get. */
  appLeftOut: Array<[RegExp, string]>
}

export const SHOP: TemplateSpec = {
  id: "shop",
  title: "shop template",
  app: "apps/market",
  overlay: "templates/shop",
  configFile: "shop.config.ts",
  packageName: "my-shop",
  appLeftOut: [
    [/^src\/test-fixtures\//, "browser-test harness pages"],
    [/^vite\.ui\.config\.ts$/, "component workbench config (monorepo only)"],
    [/^\.env\.(mainnet|prod-relays|production)$/, "monorepo dev and CI modes"],
    [
      /^(package\.json|tsconfig\.json|vite\.config\.ts|tailwind\.config\.js)$/,
      "replaced by templates/shop",
    ],
    [/^public\/images\/logo\/logo-full-bg\.svg$/, "Conduit logo artwork"],
  ],
}

export const SELL: TemplateSpec = {
  id: "sell",
  title: "seller template",
  app: "apps/merchant",
  overlay: "templates/sell",
  configFile: "sell.config.ts",
  packageName: "my-shop-seller",
  appLeftOut: [
    [/^\.env\.(mainnet|prod-relays|production)$/, "monorepo dev and CI modes"],
    [
      /^(package\.json|tsconfig\.json|vite\.config\.ts|tailwind\.config\.js)$/,
      "replaced by templates/sell",
    ],
    [/^public\/images\/logo\/logo-full-bg\.svg$/, "Conduit logo artwork"],
  ],
}

export const TEMPLATES: Record<string, TemplateSpec> = {
  shop: SHOP,
  sell: SELL,
}

// Paths under packages/ui/src that no generated project gets.
function kitLeftOut(spec: TemplateSpec): Array<[RegExp, string]> {
  return [
    [/^vite-env\.d\.ts$/, "kit's own env typing (the app's covers it)"],
    [
      /^(legal\/versions\/.*|components\/(ProductLegalVersion\.ts|ProductLegalPageLayout\.tsx|ProductPrivacyPolicy\.tsx|ProductTermsOfService\.tsx))$/,
      `Conduit's legal pages (${spec.overlay} has placeholders)`,
    ],
  ]
}

// Text that must not appear in the generated project's own files: core or
// kit source, the monorepo's scripts and workspace links.
export const FORBIDDEN = [
  "packages/core",
  "packages/ui",
  "@conduit/ui",
  "workspace:",
  "scripts/vite",
  "../../scripts/",
  "../../node_modules/",
]

// Brand scan. Every case-insensitive "conduit" in the generated project's
// text files (the vendored core included; comments count, they ship too)
// must be one of these code names or identifiers; anything left is visible
// Conduit branding and fails `bun run template:check`. Each entry is removed
// from a line before the line is checked, in this order.
export const BRAND_ALLOWED: Array<[RegExp, string]> = [
  // Owner ruling pending: the tip feature pays Conduit's fixed address. The
  // template turns tips off (tips.enabled: false in shop.config.ts).
  [
    /receiver@conduit\.cash|https:\/\/conduit\.cash\/\.well-known\/lnurlp\/receiver|Supporting Conduit's open market mission\.|Conduit's Lightning address is not accepting public zaps\.|A Lightning tip to Conduit\.|A public zap to Conduit|tip Conduit with Lightning/g,
    "tip recipient (tips are off in the template)",
  ],
  [/@conduit\//g, "package names: @conduit/core, @conduit/ui"],
  [/\bconduit-core\b/g, "the vendored core folder"],
  [/virtual:conduit-repository-contributors/g, "a build-time module id"],
  [/\brelay\.conduit\.market\b/g, "the default relay (owner ruling 2)"],
  [/wss:\/\/conduit-congee\.fly\.dev/g, "a retired relay core filters out"],
  [
    /\bconduit-(?:commerce|local-key|remote-signer-vault|remote-signer|auth-operation)\b/g,
    "browser database and lock names",
  ],
  [/\bconduit:[\w:.-]*/g, "browser storage keys and lock names (conduit:...)"],
  [
    /\bconduit(?:-shipping-policy|_shipping_table|_shipping_adjustments|_recovery_attempt|-default|\/shopper-presets|\/merchant-shipping-settings|-merchant-shipping-settings|-order-notification|-anon-zap-provider-attestation-v1|-commerce-profile|-inline-shipping)\b/g,
    "commerce protocol identifiers shared with seller apps (tags, d-tags, file name)",
  ],
  [
    /["'`]conduit["'`]/g,
    'the quoted word: the "conduit" source alias, the protocol tag name, the retired database name',
  ],
  [/\b[Cc]onduit[A-Z]\w*/g, "identifiers: ConduitX, conduitX"],
  [/\b\w*[a-z0-9]Conduit\w*/g, "identifiers: xConduitY"],
  [/\b\w*(?:CONDUIT_|_CONDUIT)\w*/g, "identifiers: CONDUIT_X, X_CONDUIT"],
  [/Sassetot-le-Mauconduit/g, "a French place name in the seller's area data"],
]

type Rel = string

let failPrefix = "create_template"

function fail(message: string): never {
  console.error(`${failPrefix}: ${message}`)
  process.exit(1)
}

function listFiles(root: string): Rel[] {
  // Tracked and new (not ignored) files: the working tree, without build
  // output or installed packages, in a stable order.
  const out = execFileSync(
    "git",
    ["ls-files", "-co", "--exclude-standard", "-z", "--", root],
    { cwd: repo, encoding: "utf8" }
  )
  return out
    .split("\0")
    .filter((path) => path && existsSync(join(repo, path)))
    .map((path) => relative(root, path).split(sep).join("/"))
    .sort()
}

function walk(root: string, skip: readonly string[] = []): Rel[] {
  const files: Rel[] = []
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort(
      (a, b) => (a.name < b.name ? -1 : 1)
    )) {
      const path = join(dir, entry.name)
      if (entry.isDirectory() && skip.includes(entry.name)) continue
      if (entry.isDirectory()) visit(path)
      else files.push(relative(root, path).split(sep).join("/"))
    }
  }
  visit(root)
  return files
}

function leftOut(path: Rel, rules: Array<[RegExp, string]>): string | null {
  return rules.find(([pattern]) => pattern.test(path))?.[1] ?? null
}

function isText(path: string): boolean {
  return (
    /\.(ts|tsx|js|mjs|cjs|json|css|html|md|svg|txt|webmanifest)$/.test(path) ||
    /(^|\/)\.(env[^/]*|gitignore)$/.test(path)
  )
}

function lineCount(text: string): number {
  return text ? text.split("\n").length - (text.endsWith("\n") ? 1 : 0) : 0
}

const IMPORT_SPECIFIER =
  /(\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|@import\s+|@config\s+)(["'])([^"'\n]+)\2/g

function asRelative(fromFile: string, target: string): string {
  const path = relative(dirname(fromFile), target).split(sep).join("/")
  return path.startsWith(".") ? path : `./${path}`
}

/**
 * Rewrites the import specifiers of one copied file. `source` is where the
 * file is in the repository, `target` where it is in the output. @conduit/ui
 * and relative paths into the kit become paths to src/ui; any other relative
 * path that leaves the copied folder is an error.
 */
function rewriteImports(
  text: string,
  source: string,
  target: string,
  out: string,
  copiedRoot: string
): string {
  return text.replace(IMPORT_SPECIFIER, (whole, lead, quote, spec: string) => {
    const [path, query = ""] = spec.split(/(?=\?)/)
    let next: string | null = null
    if (path === "@conduit/ui" || path.startsWith("@conduit/ui/")) {
      next = asRelative(
        target,
        join(out, KIT_OUT, path.slice("@conduit/ui".length))
      )
    } else if (path.startsWith(".")) {
      const resolved = resolve(dirname(source), path)
      const kitRoot = join(repo, KIT)
      if (!relative(copiedRoot, resolved).startsWith("..")) return whole
      if (!relative(kitRoot, resolved).startsWith("..")) {
        next = asRelative(
          target,
          join(out, KIT_OUT, relative(kitRoot, resolved))
        )
      } else {
        fail(
          `${relative(repo, source)} imports "${spec}", outside the copied folders`
        )
      }
    }
    return next === null ? whole : `${lead}${quote}${next}${query}${quote}`
  })
}

/**
 * After the imports: the kit's name and source path in comments and data
 * (eslint notes, the legal pages' archived-source paths) name src/ui instead.
 */
function renameKitMentions(text: string): string {
  return text
    .replaceAll(`${KIT}/`, `${KIT_OUT}/`)
    .replaceAll("@conduit/ui", KIT_OUT)
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>
}

function sortedRecord(record: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1))
  )
}

function withoutWorkspace(
  deps: unknown,
  rename: Record<string, [string, string]> = {}
): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [name, version] of Object.entries(
    (deps ?? {}) as Record<string, string>
  )) {
    if (name.startsWith("@conduit/")) continue
    const [newName, newVersion] = rename[name] ?? [name, version]
    result[newName] = newVersion
  }
  return result
}

/** Lines in the project's own files (not node_modules, dist or the vendored core) that contain a forbidden text. */
export function findForbidden(project: string): string[] {
  const hits: string[] = []
  for (const file of walk(project, ["node_modules", ".git"])) {
    if (/^(dist|vendor\/conduit-core\/dist)\//.test(file)) continue
    if (!isText(file)) continue
    const lines = readFileSync(join(project, file), "utf8").split("\n")
    lines.forEach((line, index) => {
      for (const text of FORBIDDEN)
        if (line.includes(text)) hits.push(`${file}:${index + 1}: ${text}`)
    })
  }
  return hits
}

/**
 * Lines in the project's text files, the vendored core included (not
 * node_modules or build output), that name Conduit other than as one of
 * BRAND_ALLOWED.
 */
export function findBrandMentions(project: string): string[] {
  const hits: string[] = []
  for (const file of walk(project, ["node_modules", ".git", ".tanstack"])) {
    if (/^dist\//.test(file) || !isText(file)) continue
    const lines = readFileSync(join(project, file), "utf8").split("\n")
    lines.forEach((line, index) => {
      let rest = line
      for (const [pattern] of BRAND_ALLOWED) rest = rest.replace(pattern, "")
      if (/conduit/i.test(rest))
        hits.push(`${file}:${index + 1}: ${line.trim().slice(0, 160)}`)
    })
  }
  return hits
}

/**
 * The kit's re-exports of modules the template leaves out (the kit's index
 * re-exports the legal pages): `export ... from "./x"` statements whose
 * target, relative to `file`, is in `leftOutModules` (kit paths without the
 * extension) are dropped.
 */
function withoutExportsOf(
  text: string,
  file: Rel,
  leftOutModules: ReadonlySet<string>
): string {
  return text.replace(
    /^export\s+(?:\*|\{[^}]*\})\s+from\s+"(\.{1,2}\/[^"]+)"\n/gm,
    (whole, spec: string) =>
      leftOutModules.has(join(dirname(file), spec).split(sep).join("/"))
        ? ""
        : whole
  )
}

/** Import specifiers in the vendored core that are not relative paths inside its dist or bare package names. */
export function findVendorEscapes(project: string): string[] {
  const dist = join(project, CORE_OUT, "dist")
  const hits: string[] = []
  for (const file of walk(dist)) {
    if (!/\.(js|d\.ts)$/.test(file)) continue
    const text = readFileSync(join(dist, file), "utf8")
    for (const match of text.matchAll(IMPORT_SPECIFIER)) {
      const spec = match[3]!
      const escapes = spec.startsWith(".")
        ? relative(dist, resolve(dirname(join(dist, file)), spec)).startsWith(
            ".."
          )
        : spec.startsWith("@conduit/") || spec.startsWith("/")
      if (escapes) hits.push(`${CORE_OUT}/dist/${file}: ${spec}`)
    }
  }
  if (existsSync(join(project, CORE_OUT, "src")))
    hits.push(`${CORE_OUT}/src exists`)
  return hits
}

/** Parses `<output directory>` from the command line and generates `spec` there. */
export function runCreate(spec: TemplateSpec): void {
  failPrefix = `create_${spec.id}`
  const arg = process.argv[2]
  if (!arg || arg.startsWith("-"))
    fail(`usage: bun scripts/templates/create_${spec.id}.ts <output directory>`)
  createTemplate(spec, resolve(arg))
}

export function createTemplate(spec: TemplateSpec, out: string): void {
  failPrefix = `create_${spec.id}`
  // Resolve symlinks through the nearest existing folder.
  let existing = out
  while (!existsSync(existing)) existing = dirname(existing)
  const real = join(realpathSync(existing), relative(existing, out))
  const insideRepo = relative(realpathSync(repo), real)
  if (!insideRepo.startsWith("..") && !isAbsolute(insideRepo))
    fail(`${out} is inside the repository; generate outside it`)
  if (existsSync(out) && readdirSync(out).length > 0)
    fail(`${out} exists and is not empty`)

  const coreManifest = readJson(join(repo, CORE, "package.json"))
  const coreExports = coreManifest.exports as Record<
    string,
    { "conduit-built"?: { types: string; default: string } } | null
  >
  const missing = Object.values(coreExports)
    .flatMap((entry) =>
      entry?.["conduit-built"]
        ? [entry["conduit-built"].types, entry["conduit-built"].default]
        : []
    )
    .filter((path) => !existsSync(join(repo, CORE, path)))
  if (missing.length)
    fail(
      `core is not built (missing ${missing[0]}${missing.length > 1 ? ` and ${missing.length - 1} more` : ""}). Run: bun run --filter @conduit/core build`
    )

  const written = new Map<string, { files: number; lines: number }>()
  const dropped = new Map<string, number>()
  const count = (part: string, text: string | null) => {
    const entry = written.get(part) ?? { files: 0, lines: 0 }
    entry.files += 1
    entry.lines += text === null ? 0 : lineCount(text)
    written.set(part, entry)
  }
  const put = (target: Rel, text: string | null, source: string) => {
    const path = join(out, target)
    mkdirSync(dirname(path), { recursive: true })
    if (text === null) copyFileSync(source, path)
    else writeFileSync(path, text)
  }

  // 1. The app.
  const appRoot = join(repo, spec.app)
  for (const file of listFiles(spec.app)) {
    const reason = leftOut(file, spec.appLeftOut)
    if (reason) {
      dropped.set(reason, (dropped.get(reason) ?? 0) + 1)
      continue
    }
    const source = join(appRoot, file)
    const text = isText(file)
      ? renameKitMentions(
          rewriteImports(
            readFileSync(source, "utf8"),
            source,
            join(out, file),
            out,
            appRoot
          )
        )
      : null
    put(file, text, source)
    count("app", text)
  }

  // 2. The component kit, as src/ui, with the Tailwind preset beside it.
  const kitRoot = join(repo, KIT)
  const kitFiles = listFiles(KIT)
  const KIT_LEFT_OUT = kitLeftOut(spec)
  const leftOutKitModules = new Set(
    kitFiles
      .filter((file) => leftOut(file, KIT_LEFT_OUT))
      .map((file) => file.replace(/\.tsx?$/, ""))
  )
  for (const file of kitFiles) {
    const reason = leftOut(file, KIT_LEFT_OUT)
    if (reason) {
      dropped.set(reason, (dropped.get(reason) ?? 0) + 1)
      continue
    }
    const source = join(kitRoot, file)
    const target = `${KIT_OUT}/${file}`
    const text = isText(file)
      ? renameKitMentions(
          rewriteImports(
            withoutExportsOf(
              readFileSync(source, "utf8"),
              file,
              leftOutKitModules
            ),
            source,
            join(out, target),
            out,
            kitRoot
          )
        )
      : null
    put(target, text, source)
    count("kit", text)
  }
  const preset = readFileSync(
    join(repo, "packages/ui/tailwind.preset.js"),
    "utf8"
  )
  put(`${KIT_OUT}/tailwind.preset.js`, preset, "")
  count("kit", preset)

  // The local relay for mock mode (bun run relay): the monorepo's own test
  // relay, a standalone file.
  const relay = readFileSync(join(repo, LOCAL_RELAY), "utf8")
  put("scripts/local-relay.ts", relay, "")
  count("relay", relay)

  // 3. Core, built only: dist without source maps, and a manifest for it.
  const coreDist = join(repo, CORE, "dist")
  let maps = 0
  for (const file of walk(coreDist)) {
    if (file.endsWith(".map")) {
      maps += 1
      continue
    }
    const text = readFileSync(join(coreDist, file), "utf8").replace(
      /\n\/\/# sourceMappingURL=\S+\s*$/,
      "\n"
    )
    put(`${CORE_OUT}/dist/${file}`, text, "")
    count("core", text)
  }
  dropped.set("core source maps (they point at core's source)", maps)
  const vendorExports: Record<
    string,
    { types: string; default: string } | null
  > = {}
  for (const [key, entry] of Object.entries(coreExports))
    vendorExports[key] = entry?.["conduit-built"] ?? null
  const vendorManifest = {
    name: coreManifest.name,
    version: coreManifest.version,
    description: `Built @conduit/core, vendored by the ${spec.title}. Do not edit.`,
    type: "module",
    main: vendorExports["."]!.default,
    types: vendorExports["."]!.types,
    exports: vendorExports,
    dependencies: coreManifest.dependencies,
    peerDependencies: coreManifest.peerDependencies,
  }
  const vendorText = `${JSON.stringify(vendorManifest, null, 2)}\n`
  put(`${CORE_OUT}/package.json`, vendorText, "")
  count("core", vendorText)

  // 4. The template's own files on top; its package.json gets the package
  // name and the dependencies.
  const appManifest = readJson(join(appRoot, "package.json"))
  const kitManifest = readJson(join(repo, "packages/ui/package.json"))
  const typescript: Record<string, [string, string]> = {
    "@typescript/native": ["typescript", "^7.0.2"],
  }
  const templateRoot = join(repo, spec.overlay)
  const overlayFiles = listFiles(spec.overlay)
  // The app's own store settings carry its owner's values; the overlay's
  // generic copy replaces them.
  if (!overlayFiles.includes(spec.configFile))
    fail(`${spec.overlay} has no ${spec.configFile}`)
  for (const file of overlayFiles) {
    const source = join(templateRoot, file)
    let text = isText(file) ? readFileSync(source, "utf8") : null
    if (file === "package.json") {
      const manifest = { name: spec.packageName, ...readJson(source) }
      // The overlay's own dependencies (its scripts') come first; the app's
      // and the kit's versions win.
      manifest.dependencies = sortedRecord({
        ...(manifest.dependencies as Record<string, string>),
        ...withoutWorkspace(kitManifest.dependencies),
        ...withoutWorkspace(appManifest.dependencies),
        "@conduit/core": `file:./${CORE_OUT}`,
      })
      manifest.devDependencies = sortedRecord({
        ...(manifest.devDependencies as Record<string, string>),
        ...withoutWorkspace(kitManifest.devDependencies, typescript),
        ...withoutWorkspace(appManifest.devDependencies, typescript),
      })
      text = `${JSON.stringify(manifest, null, 2)}\n`
    }
    put(file, text, source)
    count("template", text)
  }

  const forbidden = [...findForbidden(out), ...findVendorEscapes(out)]
  if (forbidden.length)
    fail(`forbidden references in ${out}:\n  ${forbidden.join("\n  ")}`)

  const title = spec.title[0]!.toUpperCase() + spec.title.slice(1)
  console.log(`${title} written to ${out}`)
  for (const [part, label] of [
    ["app", `app (${spec.app})`],
    ["kit", `component kit (${KIT} -> ${KIT_OUT})`],
    ["core", `built core (${CORE}/dist -> ${CORE_OUT})`],
    ["relay", `local relay (${LOCAL_RELAY} -> scripts/local-relay.ts)`],
    ["template", `template files (${spec.overlay})`],
  ] as const) {
    const entry = written.get(part) ?? { files: 0, lines: 0 }
    console.log(`  ${label}: ${entry.files} files, ${entry.lines} text lines`)
  }
  for (const [reason, files] of dropped)
    console.log(`  left out: ${reason}: ${files} files`)
  console.log(
    "Next: cd into it, copy .env.example to .env, bun install, bun run check"
  )
}
