// Usage (from the repo root): bun <this file> [--file <path relative to packages/core/src>] [--json out.json]
// For every top-level declaration of every core file outside protocol/, says
// whether it is pure: no I/O global, no I/O package, no config, no module-level
// state, and (transitively, across files) no dependency on a declaration that
// has one. Type-only declarations are reported as types.
import { createRequire } from "node:module"
import type tsTypes from "typescript"
import { relative, resolve, dirname } from "node:path"
import { writeFileSync } from "node:fs"
const ROOT = process.cwd()
const ts: typeof tsTypes = createRequire(ROOT + "/package.json")("typescript")
const CORE = "packages/core/src/"
const PKG = process.argv.includes("--pkg") ? process.argv[process.argv.indexOf("--pkg") + 1] : "packages/core"
const IO_GLOBALS = new Set(["WebSocket", "fetch", "window", "document", "navigator", "localStorage", "sessionStorage", "indexedDB", "Worker", "BroadcastChannel", "setInterval", "setTimeout", "crypto"])
const IO_PACKAGES = ["dexie", "react", "react-dom", "@tanstack/react-query"]
const cfgPath = resolve(ROOT, PKG, "tsconfig.json")
const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(cfgPath, ts.sys.readFile).config, ts.sys, dirname(cfgPath))
const program = ts.createProgram(parsed.fileNames, parsed.options)
const checker = program.getTypeChecker()

type Decl = { file: string; name: string; kind: "value" | "type" | "state"; lines: number; start: number; exported: boolean; direct: Set<string>; deps: Set<string>; typeDeps: Set<string>; impure?: string }
const decls = new Map<string, Decl>() // key file#name
const nodeKey = new Map<tsTypes.Node, string>()
const rel = (f: string) => relative(ROOT, f).replaceAll("\\", "/")
const inSrc = (f: string) => !f.includes("node_modules") && /^(packages|apps)\/[^/]+\/src\//.test(rel(f))
const isProtocol = (f: string) => f.startsWith(CORE + "protocol/")

function topLevelNames(st: tsTypes.Statement): { name: string; node: tsTypes.Node; kind: Decl["kind"] }[] {
  if (ts.isFunctionDeclaration(st) && st.name) return [{ name: st.name.text, node: st, kind: "value" }]
  if (ts.isClassDeclaration(st) && st.name) return [{ name: st.name.text, node: st, kind: "value" }]
  if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) return [{ name: st.name.text, node: st, kind: "type" }]
  if (ts.isEnumDeclaration(st)) return [{ name: st.name.text, node: st, kind: "value" }]
  if (ts.isVariableStatement(st)) {
    const isLet = (st.declarationList.flags & ts.NodeFlags.Const) === 0
    return st.declarationList.declarations.flatMap((d) => {
      if (!ts.isIdentifier(d.name)) return []
      const init = d.initializer
      // A const Map/Set that the file never mutates is a constant lookup table, not state.
      const isCollection = !!(init && ts.isNewExpression(init) && ts.isIdentifier(init.expression) && ["Map", "Set", "WeakMap", "WeakSet"].includes(init.expression.text))
      const mutated = isCollection && new RegExp(`\\b${d.name.text}\\s*\\.\\s*(add|delete|clear|set)\\s*\\(`).test(st.getSourceFile().text)
      const weak = !!(init && ts.isNewExpression(init) && ts.isIdentifier(init.expression) && ["WeakMap", "WeakSet"].includes(init.expression.text))
      const state = isLet || mutated || weak
      return [{ name: d.name.text, node: st, kind: state ? ("state" as const) : ("value" as const) }]
    })
  }
  return []
}

for (const sf of program.getSourceFiles()) {
  if (!inSrc(sf.fileName) || sf.isDeclarationFile) continue
  const file = rel(sf.fileName)
  for (const st of sf.statements) {
    for (const t of topLevelNames(st)) {
      const key = `${file}#${t.name}`
      const s = sf.getLineAndCharacterOfPosition(st.getStart()).line, e = sf.getLineAndCharacterOfPosition(st.getEnd()).line
      const exported = !!(ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
      decls.set(key, { file, name: t.name, kind: t.kind, lines: e - s + 1, start: s + 1, exported, direct: new Set(), deps: new Set(), typeDeps: new Set() })
      nodeKey.set(st, key)
    }
  }
}
function owningKey(d: tsTypes.Declaration): string | undefined {
  const sf = d.getSourceFile()
  if (!inSrc(sf.fileName) || sf.isDeclarationFile) return undefined
  let n: tsTypes.Node = d
  while (n.parent && !ts.isSourceFile(n.parent)) n = n.parent
  const names = ts.isStatement(n as any) ? topLevelNames(n as tsTypes.Statement) : []
  if (!names.length) return undefined
  const file = rel(sf.fileName)
  // pick the name matching the declaration when a statement declares several
  const dn = (d as any).name && ts.isIdentifier((d as any).name) ? (d as any).name.text : undefined
  const pick = names.find((x) => x.name === dn) ?? names[0]
  return `${file}#${pick.name}`
}
function inTypePosition(node: tsTypes.Node): boolean {
  for (let c: tsTypes.Node | undefined = node.parent; c; c = c.parent) {
    if (ts.isExpressionWithTypeArguments(c) && ts.isHeritageClause(c.parent)) return !(c.parent.token === ts.SyntaxKind.ExtendsKeyword && ts.isClassLike(c.parent.parent))
    if (ts.isTypeNode(c)) return !ts.isTypeQueryNode(c)
    if (ts.isStatement(c)) return false
  }
  return false
}
for (const sf of program.getSourceFiles()) {
  if (!inSrc(sf.fileName) || sf.isDeclarationFile) continue
  const file = rel(sf.fileName)
  for (const st of sf.statements) {
    const keys = topLevelNames(st).map((t) => `${file}#${t.name}`)
    if (!keys.length) continue
    const visit = (node: tsTypes.Node) => {
      if (ts.isIdentifier(node)) {
        const p = node.parent
        const isDeclName = (ts.isPropertyAccessExpression(p) && p.name === node) || (ts.isPropertyAssignment(p) && p.name === node) || ts.isPropertySignature(p) || ts.isMethodSignature(p) || (ts.isMethodDeclaration(p) && p.name === node) || (ts.isPropertyDeclaration(p) && p.name === node) || ts.isJsxAttribute(p as any)
        if (!isDeclName) {
          let sym = checker.getSymbolAtLocation(node)
          if (sym && ts.isShorthandPropertyAssignment(p)) sym = checker.getShorthandAssignmentValueSymbol(p) ?? sym
          if (sym && sym.flags & ts.SymbolFlags.Alias) { try { sym = checker.getAliasedSymbol(sym) } catch {} }
          const ds = sym?.declarations ?? []
          const typePos = inTypePosition(node)
          for (const d of ds) {
            const dsf = d.getSourceFile()
            if (dsf.isDeclarationFile || dsf.fileName.includes("node_modules")) {
              if (typePos) continue
              const pkg = dsf.fileName.includes("node_modules") ? dsf.fileName.split("node_modules/").pop()! : ""
              const pkgName = pkg.startsWith("@") ? pkg.split("/").slice(0, 2).join("/") : pkg.split("/")[0]
              if (IO_PACKAGES.includes(pkgName)) for (const k of keys) decls.get(k)!.direct.add(`package ${pkgName}`)
              else if (!dsf.fileName.includes("node_modules") || /typescript\/lib|@types\/(node|bun|web)|bun-types/.test(dsf.fileName)) { if (IO_GLOBALS.has(node.text) && !(sym!.flags & ts.SymbolFlags.Type && !(sym!.flags & ts.SymbolFlags.Value))) for (const k of keys) decls.get(k)!.direct.add(`global ${node.text}`) }
              continue
            }
            const ok = owningKey(d)
            if (!ok) continue
            for (const k of keys) { if (ok === k) continue; (typePos ? decls.get(k)!.typeDeps : decls.get(k)!.deps).add(ok) }
          }
        }
      }
      if (ts.isMetaProperty(node) && node.getText().startsWith("import.meta")) for (const k of keys) decls.get(k)!.direct.add("import.meta")
      node.forEachChild(visit)
    }
    visit(st)
  }
}
// roots
for (const d of decls.values()) {
  if (d.kind === "type") continue
  if (d.kind === "state") d.impure = "module-level state"
  else if (d.direct.size) d.impure = [...d.direct].join(", ")
  if (d.file === CORE + "config.ts" && (d.name === "config" || d.name === "configure")) d.impure = "runtime config"
}
// propagate
let changed = true
while (changed) {
  changed = false
  for (const d of decls.values()) {
    if (d.kind === "type" || d.impure) continue
    for (const k of d.deps) {
      const t = decls.get(k)
      if (!t || t.kind === "type") continue
      if (isProtocol(t.file)) continue
      if (t.impure) { d.impure = `uses ${t.name}${t.file !== d.file ? ` (${t.file})` : ""}`; changed = true; break }
    }
  }
}
const args = process.argv.slice(2)
function byFileHas(f: string): string | undefined { for (const c of [f, `${PKG}/src/${f}`, CORE + f]) if ([...decls.values()].some((d) => d.file === c)) return c; return undefined }
const onlyArg = args.includes("--file") ? args[args.indexOf("--file") + 1] : undefined
const only = onlyArg ? (byFileHas(onlyArg) ?? onlyArg) : undefined
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : undefined
const byFile = new Map<string, Decl[]>()
for (const d of decls.values()) { if (isProtocol(d.file)) continue; byFile.set(d.file, [...(byFile.get(d.file) ?? []), d]) }
const summary: any[] = []
for (const [file, ds] of [...byFile].sort()) {
  const pure = ds.filter((d) => d.kind === "value" && !d.impure), impure = ds.filter((d) => d.kind !== "type" && d.impure), types = ds.filter((d) => d.kind === "type")
  const sum = (xs: Decl[]) => xs.reduce((a, b) => a + b.lines, 0)
  // a pure declaration is blocked if it depends on a pure declaration in another non-protocol file (must move together)
  const crossPure = new Set<string>()
  for (const d of pure) for (const k of d.deps) { const t = decls.get(k); if (t && t.file !== file && !isProtocol(t.file) && t.kind !== "type" && !t.impure) crossPure.add(t.file) }
  const crossType = new Set<string>()
  for (const d of [...pure, ...types]) for (const k of [...d.typeDeps, ...(d.kind === "type" ? d.deps : [])]) { const t = decls.get(k); if (t && t.file !== file && !isProtocol(t.file)) crossType.add(t.file) }
  summary.push({ file, pureLines: sum(pure), impureLines: sum(impure), typeLines: sum(types), pureCount: pure.length, impureCount: impure.length, pureNeedsFiles: [...crossPure].sort(), typesNeedFiles: [...crossType].sort() })
  if (only && file === only) {
    console.log(`== ${file}`)
    for (const d of ds.sort((a, b) => a.start - b.start)) console.log(`${String(d.start).padStart(5)} ${String(d.lines).padStart(4)}L ${d.kind === "type" ? "type  " : d.impure ? "IMPURE" : "pure  "} ${d.exported ? "export " : "       "}${d.name}${d.impure ? "   <- " + d.impure : ""}`)
  }
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ summary, decls: [...decls.values()].filter((d) => !isProtocol(d.file)).map((d) => ({ ...d, direct: [...d.direct], deps: [...d.deps], typeDeps: [...d.typeDeps] })) }, null, 1))
if (!only) {
  console.log("pure  impure  types  file   (pure code also needs pure code from / types from)")
  for (const s of summary.filter((s) => s.file.startsWith(PKG + "/src/") && !/\/(protocol|engine|platform-web|react|wallets)\//.test(s.file.replace(PKG + "/src", ""))))
    console.log(`${String(s.pureLines).padStart(5)} ${String(s.impureLines).padStart(6)} ${String(s.typeLines).padStart(6)}  ${s.file}${s.pureNeedsFiles.length ? "   pure<-" + s.pureNeedsFiles.join(",") : ""}`)
}
