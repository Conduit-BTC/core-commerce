// Usage (repo root): bun gen-root.ts <full-barrel.ts> <names.json> <out index.ts> [--report report.json]
// names.json: the root-usage tool's JSON (its `appUi` list is used).
// For each name: resolve through the type checker to the declaring file, decide
// value / type / both from what the full barrel exports, and emit explicit
// `export { ... } from "./<declaring file>"` lines grouped by layer and file.
import { createRequire } from "node:module"
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, relative, resolve } from "node:path"
const ts = createRequire(process.cwd() + "/package.json")("typescript") as typeof import("typescript")
const [barrelArg, namesArg, outArg] = process.argv.slice(2)
const ri = process.argv.indexOf("--report")
const barrel = resolve(barrelArg)
const srcDir = resolve("packages/core/src")
const names: string[] = JSON.parse(readFileSync(namesArg, "utf8")).appUi
const cfg = ts.readConfigFile("packages/core/tsconfig.json", ts.sys.readFile)
const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, resolve("packages/core"))
const program = ts.createProgram([barrel], { ...parsed.options, noEmit: true })
const checker = program.getTypeChecker()
const moduleSym = checker.getSymbolAtLocation(program.getSourceFile(barrel)!)!
const exportsByName = new Map(checker.getExportsOfModule(moduleSym).map((s) => [s.getName(), s]))

// Files whose names must be re-exported through the previous hop instead (a test forbids importing them).
const forbidden = new Set(["protocol/kernel/verified-event-table.ts"])

type Entry = { name: string; declName: string; file: string; kind: "value" | "type" | "value+type"; via?: string }
const entries: Entry[] = []
const problems: string[] = []
for (const name of names) {
  const sym = exportsByName.get(name)
  if (!sym) { problems.push(`not exported by barrel: ${name}`); continue }
  // Walk the alias chain one hop at a time, remembering each hop's file and whether any hop is type-only.
  let cur = sym
  let typeOnly = false
  const hops: { file: string; name: string }[] = []
  for (let guard = 0; guard < 50 && cur.flags & ts.SymbolFlags.Alias; guard++) {
    const decl = cur.declarations?.[0]
    if (decl && ts.isTypeOnlyImportOrExportDeclaration(decl as any)) typeOnly = true
    const next = checker.getImmediateAliasedSymbol(cur)
    if (!next) break
    cur = next
    const d = cur.declarations?.[0]
    if (d) hops.push({ file: d.getSourceFile().fileName, name: cur.getName() })
  }
  const decl = cur.declarations?.[0]
  if (!decl) { problems.push(`no declaration: ${name}`); continue }
  const isValue = !typeOnly && !!(cur.flags & ts.SymbolFlags.Value)
  const isType = !!(cur.flags & ts.SymbolFlags.Type) || !!(cur.flags & ts.SymbolFlags.Namespace && !(cur.flags & ts.SymbolFlags.Value))
  const kind = isValue && isType ? "value+type" : isValue ? "value" : "type"
  let file = decl.getSourceFile().fileName
  let declName = cur.getName()
  let via: string | undefined
  const inCore = (f: string) => f.startsWith(srcDir + "/")
  const rel = (f: string) => relative(srcDir, f)
  if (!inCore(file) || forbidden.has(rel(file))) {
    // Use the last hop inside core that is not forbidden: where the barrel gets it from.
    via = inCore(file) ? "forbidden declaring file" : "npm package " + file.replace(/.*node_modules\//, "").split("/").slice(0, 2).join("/")
    const chainFiles = [{ file: sym.declarations![0].getSourceFile().fileName, name }, ...hops]
    let pick: { file: string; name: string } | undefined
    for (let i = chainFiles.length - 1; i >= 0; i--) {
      const h = chainFiles[i]
      if (inCore(h.file) && !forbidden.has(rel(h.file)) && h.file !== barrel && !/\/index\.ts$|\/exports\.ts$/.test(h.file)) { pick = h; break }
    }
    if (!pick) { problems.push(`no core hop for ${name} (${file})`); continue }
    // The name as exported by the picked hop is the name the consumer-visible symbol has there.
    file = pick.file
    declName = name
    const hopSym = checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(file)!)!).find((s) => s.getName() === name)
    if (!hopSym) problems.push(`picked hop ${rel(file)} does not export ${name}`)
  }
  entries.push({ name, declName, file: rel(file).replace(/\.(ts|tsx)$/, ""), kind, via })
}

// Cross-check kinds against the API snapshot of today's root.
const snap = new Map(readFileSync("scripts/ci/api_snapshot/core_root.txt", "utf8").split("\n").filter((l) => /^(value|type|value\+type)\s/.test(l)).map((l) => { const [k, n] = l.trim().split(/\s+/); return [n, k] as const }))
for (const e of entries) if (snap.get(e.name) !== e.kind) problems.push(`kind mismatch ${e.name}: checker ${e.kind}, snapshot ${snap.get(e.name)}`)

const layers: [string, RegExp, string][] = [
  ["protocol", /^protocol\//, "// protocol: pure rules and types"],
  ["engine", /^engine\//, "// engine: workflows"],
  ["platform-web", /^platform-web\//, "// platform-web: browser storage, relays, signers"],
  ["wallets", /^wallets\//, "// wallets"],
  ["react", /^react\//, "// react: hooks and providers"],
  ["other", /./, "// configuration and utilities"],
]
const byLayer = new Map<string, Map<string, Entry[]>>()
for (const e of entries) {
  const layer = layers.find(([, re]) => re.test(e.file))![0]
  const files = byLayer.get(layer) ?? byLayer.set(layer, new Map()).get(layer)!
  ;(files.get(e.file) ?? files.set(e.file, []).get(e.file)!).push(e)
}
const out: string[] = []
const counts: Record<string, { names: number; files: number }> = {}
for (const [layer, , comment] of layers) {
  const files = byLayer.get(layer)
  if (!files) continue
  if (out.length) out.push("")
  out.push(comment)
  counts[layer] = { names: 0, files: files.size }
  for (const file of [...files.keys()].sort()) {
    const specs = files.get(file)!.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map((e) => {
      const n = e.declName === e.name ? e.name : `${e.declName} as ${e.name}`
      return e.kind === "type" ? `type ${n}` : n
    })
    counts[layer].names += specs.length
    out.push(`export { ${specs.join(", ")} } from "./${file}"`)
  }
}
writeFileSync(outArg, out.join("\n") + "\n")
const vias = entries.filter((e) => e.via).map((e) => `${e.name} <- ${e.file} (${e.via})`)
console.log(`names ${entries.length}: value ${entries.filter((e) => e.kind === "value").length}, type ${entries.filter((e) => e.kind === "type").length}, value+type ${entries.filter((e) => e.kind === "value+type").length}; files ${new Set(entries.map((e) => e.file)).size}`)
console.log("per layer:", JSON.stringify(counts))
console.log("not from declaring file:\n  " + (vias.join("\n  ") || "none"))
console.log("renamed:", entries.filter((e) => e.declName !== e.name).map((e) => `${e.declName} as ${e.name}`).join(", ") || "none")
console.log("problems:\n  " + (problems.join("\n  ") || "none"))
if (ri > 0) writeFileSync(process.argv[ri + 1], JSON.stringify(entries, null, 1))
