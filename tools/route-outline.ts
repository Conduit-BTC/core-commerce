// Usage: bun route-outline.ts <file...>  Lists top-level declarations of a .tsx file:
// kind (component = contains JSX, hook = name starts with use, fn, const, type), lines.
import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
const ts = createRequire(process.cwd() + "/package.json")("typescript") as typeof import("typescript")
for (const file of process.argv.slice(2)) {
  const src = readFileSync(file, "utf8")
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const rows: { name: string; kind: string; start: number; lines: number; hooks: number }[] = []
  const hasJsx = (n: any): boolean => { let f = false; const v = (x: any) => { if (f) return; if (ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x) || ts.isJsxFragment(x)) { f = true; return } ts.forEachChild(x, v) }; v(n); return f }
  const hookCalls = (n: any): number => { let c = 0; const v = (x: any) => { if (ts.isCallExpression(x) && ts.isIdentifier(x.expression) && /^use[A-Z]/.test(x.expression.text)) c++; ts.forEachChild(x, v) }; v(n); return c }
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) continue
    const start = sf.getLineAndCharacterOfPosition(st.getStart()).line + 1
    const end = sf.getLineAndCharacterOfPosition(st.getEnd()).line + 1
    let name = "?", kind = "stmt"
    if (ts.isFunctionDeclaration(st)) { name = st.name?.text ?? "?"; kind = hasJsx(st) ? "component" : /^use[A-Z]/.test(name) ? "hook" : "fn" }
    else if (ts.isVariableStatement(st)) { name = st.declarationList.declarations.map((d) => d.name.getText()).join(","); kind = hasJsx(st) ? "component" : /^use[A-Z]/.test(name) ? "hook" : "const" }
    else if (ts.isTypeAliasDeclaration(st) || ts.isInterfaceDeclaration(st)) { name = st.name.text; kind = "type" }
    else if (ts.isClassDeclaration(st)) { name = st.name?.text ?? "?"; kind = "class" }
    rows.push({ name, kind, start, lines: end - start + 1, hooks: hookCalls(st) })
  }
  const total = src.split("\n").length
  const by: Record<string, number> = {}
  for (const r of rows) by[r.kind] = (by[r.kind] ?? 0) + r.lines
  console.log(`\n== ${file}  ${total} lines; by kind: ${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(", ")}`)
  for (const r of rows.filter((r) => r.lines >= Number(process.env.MIN ?? 25) || r.kind === "component")) console.log(`${String(r.start).padStart(5)} ${String(r.lines).padStart(5)}L ${r.kind.padEnd(9)} hooks=${String(r.hooks).padStart(3)} ${r.name.slice(0, 60)}`)
  console.log(`  (${rows.filter((r) => r.kind !== "component" && r.kind !== "type").length} non-component value declarations, ${rows.filter((r) => r.kind === "type").length} types, ${rows.filter((r) => r.kind === "component").length} components)`)
}
