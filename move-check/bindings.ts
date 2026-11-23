// (market-payment copy: a map key with a slash is relative to apps/merchant/src, e.g. hooks/useX)
// Usage (repo root): bun bindings.ts <head-tree> <map.json>
// map.json: { "<origName>": ["<candidate file>", ...] }  (same lists as verify2)
// For every top-level declaration of the 14 app files at HEAD, walks the
// declaration at HEAD and at its new place in parallel and checks that every
// identifier resolves (through the type checker, aliases followed) to the same
// declaration: same npm/lib file, same unchanged repo file and declaration, or
// the moved counterpart of a moved declaration. Byte-identical text plus
// identical bindings means the moved code means the same thing.
import { createRequire } from "node:module"
import type tsTypes from "typescript"
import { readFileSync, realpathSync, existsSync } from "node:fs"
import { resolve, dirname, relative } from "node:path"
const ROOT = process.cwd()
const ts: typeof tsTypes = createRequire(ROOT + "/package.json")("typescript")
const HEAD = realpathSync(process.argv[2])
const map: Record<string, string[]> = JSON.parse(readFileSync(process.argv[3], "utf8"))

function program(root: string, extra: string[]) {
  const cfgPath = resolve(root, "apps/merchant/tsconfig.json")
  const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(cfgPath, ts.sys.readFile).config, ts.sys, dirname(cfgPath))
  return ts.createProgram([...parsed.fileNames, ...extra.map((e) => resolve(root, e))], parsed.options)
}
const newFiles = [...new Set(Object.values(map).flat())]
const origPath = (n: string) => { const b = `apps/merchant/src/${n.includes("/") ? n : "lib/" + n}`; return existsSync(resolve(HEAD, b + ".tsx")) ? b + ".tsx" : b + ".ts" }
const A = program(HEAD, Object.keys(map).map(origPath))
const B = program(ROOT, newFiles)
const ca = A.getTypeChecker(), cb = B.getTypeChecker()

type Top = { name: string; node: tsTypes.Statement }
function tops(sf: tsTypes.SourceFile): Top[] {
  const out: Top[] = []
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) continue
    if (ts.isVariableStatement(st)) out.push({ name: st.declarationList.declarations.map((d) => d.name.getText()).join(","), node: st })
    else if ((st as any).name) out.push({ name: (st as any).name.text, node: st })
  }
  return out
}
// moved map: "apps/merchant/src/lib/x.ts#name" -> "new/file.ts#name"
const moved = new Map<string, string>()
const pairs: { orig: string; name: string; a: tsTypes.Statement; b: tsTypes.Statement; bFile: string }[] = []
for (const [origName, candidates] of Object.entries(map)) {
  const aFile = origPath(origName)
  const asf = A.getSourceFile(resolve(HEAD, aFile))
  if (!asf) throw new Error("not in HEAD program: " + aFile)
  for (const t of tops(asf)) {
    const hits = candidates.flatMap((c) => {
      const bsf = B.getSourceFile(resolve(ROOT, c))
      if (!bsf) throw new Error("not in new program: " + c)
      return tops(bsf).filter((x) => x.name === t.name).map((x) => ({ c, x }))
    })
    if (hits.length !== 1) throw new Error(`${origName}#${t.name}: ${hits.length} counterparts`)
    moved.set(`${aFile}#${t.name}`, `${hits[0].c}#${t.name}`)
    pairs.push({ orig: aFile, name: t.name, a: t.node, b: hits[0].x.node, bFile: hits[0].c })
  }
}

function identifiers(node: tsTypes.Node): tsTypes.Identifier[] {
  const out: tsTypes.Identifier[] = []
  const visit = (n: tsTypes.Node) => { if (ts.isIdentifier(n)) out.push(n); n.forEachChild(visit) }
  visit(node)
  return out
}
function topOf(n: tsTypes.Node): tsTypes.Node | undefined {
  let c: tsTypes.Node = n
  while (c.parent && !ts.isSourceFile(c.parent)) c = c.parent
  return c.parent ? c : undefined
}
function topName(st: tsTypes.Node): string {
  if (ts.isVariableStatement(st)) return st.declarationList.declarations.map((d) => d.name.getText()).join(",")
  if ((st as any).name) return (st as any).name.text
  return `<${ts.SyntaxKind[st.kind]}>`
}
function keyOf(decl: tsTypes.Declaration, root: string, isHead: boolean, self: tsTypes.Statement): string {
  const sf = decl.getSourceFile()
  const file = sf.fileName
  let real = file
  try { real = realpathSync(file) } catch {}
  if (real.includes("/node_modules/") || !real.startsWith(root + "/")) return `ext:${real}#${(decl as any).name?.getText?.() ?? ts.SyntaxKind[decl.kind]}@${decl.pos}`
  const rel = relative(root, real)
  const top = topOf(decl) ?? decl
  // index of the declaring identifier among the identifiers of its top-level statement
  const ids = identifiers(top)
  const nameNode = (decl as any).name as tsTypes.Node | undefined
  const idx = nameNode ? ids.findIndex((i) => i === nameNode) : -1
  const within = `${idx}:${ts.SyntaxKind[decl.kind]}`
  if (top === self) return `self#${within}`
  const tname = topName(top)
  let loc = `${rel}#${tname}`
  if (isHead && moved.has(loc)) loc = moved.get(loc)!
  return `${loc}#${within}`
}
function resolveKey(id: tsTypes.Identifier, checker: tsTypes.TypeChecker, root: string, isHead: boolean, self: tsTypes.Statement): string {
  let sym = ts.isShorthandPropertyAssignment(id.parent) ? checker.getShorthandAssignmentValueSymbol(id.parent) : checker.getSymbolAtLocation(id)
  if (!sym) return "nosymbol"
  if (sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym)
  const decls = sym.declarations ?? []
  if (decls.length === 0) return `nodecl:${sym.name}`
  return decls.map((d) => keyOf(d, root, isHead, self)).sort().join(" | ")
}
let checked = 0, bad = 0, external = 0, repo = 0, self = 0, movedRefs = 0
// Declarations whose text changed by an extraction under storage rule 2 are checked by extraction-check.ts instead.
const skip = new Set((process.env.SKIP_DECLS ?? "").split(",").filter(Boolean))
const skipped: string[] = []
for (const p of pairs) {
  if (skip.has(`${p.orig}#${p.name}`)) { skipped.push(p.name); continue }
  const ia = identifiers(p.a), ib = identifiers(p.b)
  if (ia.length !== ib.length) { bad++; console.log(`DIFFERENT identifier count: ${p.orig}#${p.name}`); continue }
  for (let i = 0; i < ia.length; i++) {
    if (ia[i].text !== ib[i].text) { bad++; console.log(`DIFFERENT identifier text: ${p.orig}#${p.name} ${ia[i].text} / ${ib[i].text}`); break }
    const ka = resolveKey(ia[i], ca, HEAD, true, p.a), kb = resolveKey(ib[i], cb, ROOT, false, p.b)
    checked++
    if (ka.startsWith("ext:")) external++; else if (ka.startsWith("self#")) self++; else if (ka.includes("packages/core/src/") && [...moved.values()].some((v) => ka.startsWith(v + "#"))) movedRefs++; else repo++
    if (ka !== kb) { bad++; console.log(`BINDING DIFFERS in ${p.orig}#${p.name}: \`${ia[i].text}\`\n   HEAD: ${ka}\n   now:  ${kb}`) }
  }
}
if (skipped.length) console.log(`not compared here (changed by an extraction, see extraction-check): ${skipped.join(", ")}`)
console.log(`${pairs.length - skipped.length} declarations, ${checked} identifiers checked: ${self} bind inside their own declaration, ${movedRefs} to another moved declaration, ${repo} to an unmoved repo declaration, ${external} to npm or TypeScript library declarations; ${bad} differences`)
process.exit(bad ? 1 : 0)
