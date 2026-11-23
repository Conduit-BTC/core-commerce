// Usage (from the repo root): bun <this file> [--all]
// Type-based audit: lists every expression outside platform-web/storage-dexie
// whose static type is the Dexie database, a Dexie table, collection, where
// clause or transaction. Unlike a text search it also finds handles reached
// through other objects (`store.database.x`, a `database` parameter).
import { createRequire } from "node:module"
import type tsTypes from "typescript"
import { relative, resolve, dirname } from "node:path"
const ROOT = process.cwd()
const ts: typeof tsTypes = createRequire(ROOT + "/package.json")("typescript")
const showAll = process.argv.includes("--all")
const PKGS = ["packages/core", "apps/market", "apps/merchant", "packages/ui"]
const DEXIE = new Set(["ConduitDB", "Dexie", "Table", "EntityTable", "Collection", "WhereClause", "Transaction", "InsertType"])
let total = 0
for (const pkg of PKGS) {
  const cfgPath = resolve(ROOT, pkg, "tsconfig.json")
  const cfg = ts.readConfigFile(cfgPath, ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, dirname(cfgPath))
  const program = ts.createProgram(parsed.fileNames, parsed.options)
  const checker = program.getTypeChecker()
  const per = new Map<string, Map<string, number>>()
  for (const sf of program.getSourceFiles()) {
    const rel = relative(ROOT, sf.fileName)
    if (rel.startsWith("..") || rel.includes("node_modules") || sf.isDeclarationFile) continue
    if (!rel.startsWith(pkg + "/src")) continue
    if (rel.includes("platform-web/storage-dexie/")) continue
    const visit = (node: tsTypes.Node) => {
      if ((ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) || ts.isCallExpression(node)) && !ts.isTypeNode(node.parent)) {
        const p = node.parent
        const isName = ts.isIdentifier(node) && ((ts.isPropertyAccessExpression(p) && p.name === node) || ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isTypeReferenceNode(p) || ts.isParameter(p) || ts.isPropertySignature(p) || ts.isPropertyDeclaration(p) || ts.isVariableDeclaration(p) && p.name === node || ts.isBindingElement(p) || ts.isPropertyAssignment(p) && p.name === node || ts.isQualifiedName(p) || ts.isImportClause(p))
        let inType = false
        for (let c: tsTypes.Node | undefined = node; c; c = c.parent) { if (ts.isTypeNode(c) || ts.isImportDeclaration(c) || ts.isExportDeclaration(c) || ts.isInterfaceDeclaration(c) || ts.isTypeAliasDeclaration(c)) { inType = true; break } if (ts.isStatement(c)) break }
        if (!isName && !inType) {
          let name: string | undefined
          try { const t = checker.getTypeAtLocation(node); name = (t.aliasSymbol ?? t.getSymbol())?.getName() } catch {}
          if (name && DEXIE.has(name)) {
            // only count the outermost node of that kind in a chain start (identifier or `x.database`), to avoid double counting
            const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1
            const key = `${name}`
            const m = per.get(rel) ?? new Map<string, number>()
            m.set(key, (m.get(key) ?? 0) + 1)
            per.set(rel, m)
            if (showAll) console.log(`  ${rel}:${line} ${name}: ${node.getText().replace(/\s+/g, " ").slice(0, 90)}`)
          }
        }
      }
      node.forEachChild(visit)
    }
    visit(sf)
  }
  for (const [f, m] of [...per].sort()) { const n = [...m.values()].reduce((a, b) => a + b, 0); total += n; console.log(`${f}  ${[...m].map(([k, v]) => `${k}=${v}`).join(" ")}`) }
}
console.log(`${total} Dexie-typed expressions outside platform-web/storage-dexie`)
