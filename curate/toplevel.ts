// Usage (repo root): bun toplevel.ts <file>...
// Prints every top-level statement that runs code at import time beyond declarations:
// expression statements, and variable initializers / class static parts / export
// default expressions containing a call, `new`, assignment, await or tagged template.
import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
const ts = createRequire(process.cwd() + "/package.json")("typescript") as typeof import("typescript")
const runs = (n: ts.Node): ts.Node[] => {
  const hits: ts.Node[] = []
  const visit = (x: ts.Node) => {
    if (ts.isFunctionLike(x) && !ts.isClassStaticBlockDeclaration(x as any)) return // bodies run later
    if (ts.isClassDeclaration(x) || ts.isClassExpression(x)) {
      for (const m of x.members) if (ts.isClassStaticBlockDeclaration(m) || (ts.isPropertyDeclaration(m) && m.modifiers?.some((k) => k.kind === ts.SyntaxKind.StaticKeyword) && m.initializer)) visit(m)
      for (const h of x.heritageClauses ?? []) for (const t of h.types) visit(t.expression)
      return
    }
    if (ts.isCallExpression(x) || ts.isNewExpression(x) || ts.isTaggedTemplateExpression(x) || ts.isAwaitExpression(x) || (ts.isBinaryExpression(x) && x.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && x.operatorToken.kind <= ts.SyntaxKind.LastAssignment) || ts.isDecorator(x)) hits.push(x)
    ts.forEachChild(x, visit)
  }
  visit(n)
  return hits
}
for (const file of process.argv.slice(2)) {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: string[] = []
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) || ts.isExportDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isFunctionDeclaration(st) || ts.isModuleDeclaration(st) && st.modifiers?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) continue
    if (ts.isEnumDeclaration(st)) { found.push(`enum ${st.name.text} (line ${sf.getLineAndCharacterOfPosition(st.getStart()).line + 1})`); continue }
    const hits = ts.isExpressionStatement(st) ? [st] : runs(st)
    for (const h of hits) found.push(`line ${sf.getLineAndCharacterOfPosition(h.getStart()).line + 1}: ${h.getText().replace(/\s+/g, " ").slice(0, 140)}`)
  }
  console.log(`${file}: ${found.length ? "" : "declarations only"}`)
  for (const f of found) console.log("   " + f)
}
