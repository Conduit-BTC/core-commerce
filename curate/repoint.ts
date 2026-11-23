// Usage (repo root): bun repoint.ts [--write]
// Finds every import/export statement and dynamic import in non-app code that
// resolves to packages/core/src/index.ts. A statement keeps the root if every
// name it uses is public; otherwise it is pointed at the internal barrel.
import { createRequire } from "node:module"
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
const ts = createRequire(process.cwd() + "/package.json")("typescript") as typeof import("typescript")
const root = process.cwd()
const write = process.argv.includes("--write")
const rootIndex = resolve("packages/core/src/index.ts")
const internal = resolve("packages/core/src/internal.ts")
// Public names = what the new index.ts exports.
const idx = ts.createSourceFile("i.ts", readFileSync(rootIndex, "utf8"), ts.ScriptTarget.Latest)
const pub = new Set<string>()
for (const s of idx.statements) if (ts.isExportDeclaration(s) && s.exportClause && ts.isNamedExports(s.exportClause)) for (const e of s.exportClause.elements) pub.add(e.name.text)
const dirs = ["tests", "packages/core/tests", "scripts", "apps/market/scripts", "apps/merchant/scripts", "packages/ui/workbench", "packages/ui/tests", "apps/market/tests", "apps/merchant/tests", "e2e", "playwright.config.ts"]
const walk = (d: string, out: string[] = []) => { try { if (statSync(d).isFile()) { out.push(d); return out } } catch { return out } for (const f of readdirSync(d)) { if (f === "node_modules" || f === "dist") continue; const p = join(d, f); if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx|mts)$/.test(f) && !f.endsWith(".d.ts")) out.push(p) } return out }
const cfg = ts.readConfigFile("tsconfig.json", ts.sys.readFile)
const opts = ts.parseJsonConfigFileContent(cfg.config, ts.sys, root).options
const host = ts.createCompilerHost(opts)
let changedFiles = 0, keptStmts = 0, movedStmts = 0
const dynamic: string[] = []
for (const file of dirs.flatMap((d) => walk(d))) {
  const text = readFileSync(file, "utf8")
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const edits: { start: number; end: number; text: string }[] = []
  const toInternal = () => { let r = relative(dirname(resolve(file)), internal).replace(/\.ts$/, ""); if (!r.startsWith(".")) r = "./" + r; return r }
  const visit = (n: ts.Node) => {
    let lit: ts.StringLiteral | undefined, names: string[] | null = null
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      lit = n.moduleSpecifier
      names = []
      if (ts.isImportDeclaration(n)) { const c = n.importClause; if (c?.name) names = null; const nb = c?.namedBindings; if (nb && ts.isNamedImports(nb)) for (const e of nb.elements) names?.push((e.propertyName ?? e.name).text); else if (nb) names = null }
      else if (n.exportClause && ts.isNamedExports(n.exportClause)) for (const e of n.exportClause.elements) names.push((e.propertyName ?? e.name).text); else names = null
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) {
      lit = n.arguments[0]; names = null
    } else if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) && ts.isStringLiteral(n.argument.literal)) {
      lit = n.argument.literal; names = n.qualifier ? [ts.isIdentifier(n.qualifier) ? n.qualifier.text : n.qualifier.getText().split(".")[0]] : null
    }
    if (lit) {
      const r = ts.resolveModuleName(lit.text, file, opts, host).resolvedModule
      if (r && resolve(r.resolvedFileName) === rootIndex) {
        const missing = names === null ? ["<namespace/default/dynamic>"] : names.filter((x) => !pub.has(x))
        const where = `${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} "${lit.text}"`
        if (names === null) dynamic.push(where)
        if (missing.length) { movedStmts++; edits.push({ start: lit.getStart() + 1, end: lit.getEnd() - 1, text: toInternal() }); console.log(`MOVE ${where} missing: ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? ` (+${missing.length - 6})` : ""}`) }
        else { keptStmts++; console.log(`KEEP ${where} (${names!.length} names)`) }
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  if (edits.length) {
    changedFiles++
    let t = text
    for (const e of edits.sort((a, b) => b.start - a.start)) t = t.slice(0, e.start) + e.text + t.slice(e.end)
    if (write) writeFileSync(file, t)
  }
}
console.log(`statements kept on root: ${keptStmts}; moved to internal: ${movedStmts}; files changed: ${changedFiles}`)
console.log("namespace/default/dynamic uses of the root:\n  " + (dynamic.join("\n  ") || "none"))
