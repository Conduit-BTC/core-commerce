// Usage (repo root): bun root-usage-public.ts (adapted copy of tools/root-usage.ts) [--json out.json]
// Which names do apps, ui, tests and scripts import from the core package root ("@conduit/core"),
// and from which subpaths? Uses the TypeScript parser; counts import and export-from specifiers.
import { createRequire } from "node:module"
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
const ts = createRequire(process.cwd() + "/package.json")("typescript") as typeof import("typescript")
const groups: Record<string, string[]> = { market: ["apps/market/src"], merchant: ["apps/merchant/src"], ui: ["packages/ui/src"], tests: ["tests", "packages/core/tests"], scripts: ["scripts"] }
const walk = (d: string, out: string[] = []) => { for (const f of readdirSync(d)) { if (f === "node_modules" || f === "dist") continue; const p = join(d, f); if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(f) && !f.endsWith(".d.ts")) out.push(p) } return out }
const rootNames: Record<string, Set<string>> = {}; const subpaths: Record<string, Set<string>> = {}; const star: string[] = []
for (const [g, dirs] of Object.entries(groups)) for (const dir of dirs) for (const file of walk(dir)) {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, false, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const visit = (n: any) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      const spec = n.moduleSpecifier.text
      const isRoot = spec === "@conduit/core" || (g === "tests" && /(^|\/)src$/.test(spec) && file.startsWith("packages/core/tests")) || (g === "tests" && /packages\/core\/src$/.test(spec))
      if (isRoot) {
        const names: string[] = []
        if (ts.isImportDeclaration(n)) { const c = n.importClause; if (c?.name) names.push("default"); const nb = c?.namedBindings; if (nb && ts.isNamedImports(nb)) for (const e of nb.elements) names.push((e.propertyName ?? e.name).text); else if (nb) star.push(file) }
        else if (n.exportClause && ts.isNamedExports(n.exportClause)) for (const e of n.exportClause.elements) names.push((e.propertyName ?? e.name).text); else star.push(file)
        for (const nm of names) (rootNames[nm] ??= new Set()).add(g)
      } else if (spec.startsWith("@conduit/core/")) (subpaths[spec] ??= new Set()).add(g)
    }
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteral(n.arguments[0]) && n.arguments[0].text.startsWith("@conduit/core")) (subpaths["dynamic:" + n.arguments[0].text] ??= new Set()).add(g)
    ts.forEachChild(n, visit)
  }
  visit(sf)
}
// Adapted: the names come from the curated root's explicit export lists, not the API snapshot.
const rootSf = ts.createSourceFile("index.ts", readFileSync("packages/core/src/index.ts", "utf8"), ts.ScriptTarget.Latest)
const snapshot: string[] = []
for (const st of rootSf.statements) { if (!ts.isExportDeclaration(st)) continue; if (!st.exportClause) throw new Error("export * in the root"); if (ts.isNamedExports(st.exportClause)) for (const e of st.exportClause.elements) snapshot.push(e.name.text) }
const used = (gs: string[]) => snapshot.filter((n) => [...(rootNames[n] ?? [])].some((g) => gs.includes(g)))
const appUi = used(["market", "merchant", "ui"]); const withTests = used(["market", "merchant", "ui", "tests", "scripts"])
console.log(`root names: ${snapshot.length}; used by apps or ui: ${appUi.length}; by market ${used(["market"]).length}, merchant ${used(["merchant"]).length}, ui ${used(["ui"]).length}; used only by tests or scripts: ${withTests.length - appUi.length}; used by nobody outside core: ${snapshot.length - withTests.length}`)
console.log("imported from root but not in the curated root:", Object.keys(rootNames).filter((n) => !snapshot.includes(n)).slice(0, 20).join(", "))
console.log("namespace or star imports of the root:", [...new Set(star)].join(", ") || "none")
console.log("subpaths:"); for (const [s, g] of Object.entries(subpaths).sort()) console.log(`  ${s}  <- ${[...g].join(",")}`)
const i = process.argv.indexOf("--json"); if (i > 0) writeFileSync(process.argv[i + 1], JSON.stringify({ appUi, testsOnly: withTests.filter((n) => !appUi.includes(n)), byName: Object.fromEntries(Object.entries(rootNames).map(([k, v]) => [k, [...v]])) }, null, 1))
