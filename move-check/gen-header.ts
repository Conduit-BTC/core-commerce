// Usage (repo root): bun gen-header.ts <head-tree> <plan.json> <out-dir>
// plan.json: { "<orig base name>": { outputs: [{ path, decls: [...], addExport?: [...] }] }, ... }
// For every output, works out through the type checker (on the HEAD tree) which imported
// names and which sibling declarations its declarations refer to, and writes
// <out-dir>/spec-<name>.json for split2.ts with an import header that names, for each
// identifier, the file that declares it (or, for a declaration moved by this plan, the
// file it moves to). Core outputs import by relative path; app outputs import core names
// from "@conduit/core". The header is only imports; bindings.ts checks the result.
import { createRequire } from "node:module"
import type tsTypes from "typescript"
import { readFileSync, writeFileSync, realpathSync, existsSync } from "node:fs"
import { resolve, dirname, relative } from "node:path"
const ROOT = process.cwd()
const ts: typeof tsTypes = createRequire(ROOT + "/package.json")("typescript")
const HEAD = realpathSync(process.argv[2])
const plan: Record<string, { outputs: { path: string; decls: string[]; addExport?: string[] }[] }> = JSON.parse(readFileSync(process.argv[3], "utf8"))
const outDir = process.argv[4]
const origBase = (n: string) => `apps/merchant/src/${n.includes("/") ? n : "lib/" + n}`
const origRel = (n: string) => (existsSync(resolve(HEAD, origBase(n) + ".tsx")) ? origBase(n) + ".tsx" : origBase(n) + ".ts")
const cfgPath = resolve(HEAD, "apps/merchant/tsconfig.json")
const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(cfgPath, ts.sys.readFile).config, ts.sys, dirname(cfgPath))
const program = ts.createProgram(parsed.fileNames, parsed.options)
const checker = program.getTypeChecker()
// where each top-level declaration of each planned file goes
const dest = new Map<string, string>() // "apps/merchant/src/lib/x.ts#name" -> output path
for (const [name, p] of Object.entries(plan)) for (const o of p.outputs) for (const d of o.decls) dest.set(`${origRel(name)}#${d}`, o.path)
const topName = (st: tsTypes.Node): string[] => ts.isVariableStatement(st) ? st.declarationList.declarations.map((d) => d.name.getText()) : (st as any).name ? [(st as any).name.text] : []
function inTypePosition(node: tsTypes.Node): boolean {
  for (let c: tsTypes.Node | undefined = node.parent; c; c = c.parent) {
    if (ts.isExpressionWithTypeArguments(c) && ts.isHeritageClause(c.parent)) return !(c.parent.token === ts.SyntaxKind.ExtendsKeyword && ts.isClassLike(c.parent.parent))
    if (ts.isTypeNode(c)) return !ts.isTypeQueryNode(c)
    if (ts.isStatement(c)) return false
  }
  return false
}
function topOf(n: tsTypes.Node): tsTypes.Node { let c = n; while (c.parent && !ts.isSourceFile(c.parent)) c = c.parent; return c }
function spec(fromFile: string, toFile: string): string {
  if (fromFile.startsWith("apps/")) {
    if (toFile.startsWith("packages/core/src/")) return "@conduit/core"
    if (toFile.startsWith("packages/ui/src/")) return "@conduit/ui"
  }
  let r = relative(dirname(fromFile), toFile).replace(/\.tsx?$/, "")
  if (r.endsWith("/index")) r = r.slice(0, -"/index".length)
  if (r === "index") r = "."
  return r.startsWith(".") ? r : "./" + r
}
for (const [name, p] of Object.entries(plan)) {
  const sf = program.getSourceFile(resolve(HEAD, origRel(name)))
  if (!sf) throw new Error("not in HEAD program: " + name)
  const outputs = p.outputs.map((o) => ({ ...o, need: new Map<string, Map<string, { type: boolean; valueUse: boolean }>>() })) // module -> name -> flags
  const order = new Map<string, number>() // name -> position of its import specifier (or, for a sibling declaration, past the end of the file plus its position)
  const add = (o: (typeof outputs)[number], mod: string, id: string, declaredTypeOnly: boolean, usedAsValue: boolean, pos: number) => {
    const m = o.need.get(mod) ?? new Map(); o.need.set(mod, m)
    const e = m.get(id) ?? { type: declaredTypeOnly, valueUse: false }
    e.type = e.type && declaredTypeOnly; e.valueUse = e.valueUse || usedAsValue; m.set(id, e)
    order.set(id, pos)
  }
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) continue
    const names = topName(st)
    const o = outputs.find((x) => names.some((n) => x.decls.includes(n)))
    if (!o) throw new Error(`${name}: not assigned: ${names}`)
    const visit = (n: tsTypes.Node) => {
      if (ts.isIdentifier(n)) {
        const parent = n.parent
        const isPropName = (ts.isPropertyAccessExpression(parent) && parent.name === n) || (ts.isPropertyAssignment(parent) && parent.name === n) || (ts.isPropertySignature(parent) && parent.name === n) || (ts.isMethodDeclaration(parent) && parent.name === n) || (ts.isPropertyDeclaration(parent) && parent.name === n) || (ts.isBindingElement(parent) && parent.propertyName === n) || (ts.isQualifiedName(parent) && parent.right === n)
        if (!isPropName) {
          const local = ts.isShorthandPropertyAssignment(parent) ? checker.getShorthandAssignmentValueSymbol(parent) : checker.getSymbolAtLocation(n)
          const d0 = local?.declarations?.[0]
          if (local && d0 && d0.getSourceFile() === sf) {
            if (ts.isImportSpecifier(d0)) {
              const imp = d0.parent.parent.parent as tsTypes.ImportDeclaration
              const typeOnly = d0.isTypeOnly || !!imp.importClause?.isTypeOnly
              const modText = (imp.moduleSpecifier as tsTypes.StringLiteral).text
              if (d0.propertyName) throw new Error("renamed import not handled: " + d0.getText())
              let target = checker.getAliasedSymbol(local)
              const td = target.declarations?.[0]
              if (!td) throw new Error("no declaration for " + n.text)
              const tf = relative(HEAD, realpathSync(td.getSourceFile().fileName))
              let mod: string
              if (tf.includes("node_modules/")) mod = modText
              else {
                const moved = dest.get(`${tf}#${n.text}`)
                mod = spec(o.path, moved ?? tf)
              }
              add(o, mod, n.text, typeOnly, !typeOnly, d0.getStart())
            } else if (ts.isSourceFile(topOf(d0).parent) && topOf(d0) !== st && (topOf(d0) === d0 || ts.isVariableStatement(topOf(d0)))) {
              // another top-level declaration of the same file
              const other = outputs.find((x) => x.decls.includes(n.text))
              if (other && other !== o) {
                // a sibling class or const referred to only in type positions is imported as a type
                const isType = ts.isInterfaceDeclaration(d0) || ts.isTypeAliasDeclaration(d0) || inTypePosition(n)
                add(o, spec(o.path, other.path), n.text, isType, !isType, sf.getEnd() + d0.getStart())
                const exported = ts.canHaveModifiers(topOf(d0)) && ts.getModifiers(topOf(d0) as any)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
                if (!exported && !(other.addExport ?? []).includes(n.text)) throw new Error(`${name}: ${n.text} is private, is used by ${names} in ${o.path}, and is not in addExport of ${other.path}`)
              }
            }
          }
        }
      }
      n.forEachChild(visit)
    }
    visit(st)
  }
  for (const o of outputs) for (const e of o.addExport ?? []) {
    const users = outputs.filter((x) => x !== o && [...x.need.values()].some((m) => m.has(e)))
    if (!users.length) console.log(`note: ${name}: ${e} gains export in ${o.path} but no other output of this file uses it`)
  }
  const out = {
    source: `${outDir}/orig/${origRel(name).split("/").pop()}`,
    outputs: outputs.map((o) => {
      let header = ""
      const mods = [...o.need].map(([mod, names]) => ({ mod, els: [...names].map(([id, f]) => ({ id, type: f.type })).sort((a, b) => order.get(a.id)! - order.get(b.id)!) }))
      mods.sort((a, b) => order.get(a.els[0].id)! - order.get(b.els[0].id)!)
      for (const { mod, els } of mods) {
        const allType = els.every((e) => e.type)
        header += allType ? `import type { ${els.map((e) => e.id).join(", ")} } from "${mod}"\n` : `import { ${els.map((e) => (e.type ? "type " : "") + e.id).join(", ")} } from "${mod}"\n`
      }
      return { path: o.path, decls: o.decls, ...(o.addExport?.length ? { addExport: o.addExport } : {}), header }
    }),
  }
  writeFileSync(`${outDir}/spec-${name.replace("/", "_")}.json`, JSON.stringify(out, null, 1))
  for (const o of out.outputs) console.log(`== ${name} -> ${o.path}\n${o.header}`)
}
