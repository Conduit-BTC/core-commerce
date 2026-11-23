// (market-payment copy: an origName with a slash is relative to apps/merchant/src, e.g. hooks/useX)
// Usage (repo root): bun verify2.ts <orig-dir> <origName>=<candidate>[,<candidate>...] ...
// For every top-level declaration of `git show HEAD:apps/merchant/src/lib/<origName>.ts`
// (also saved in <orig-dir>), finds the same-named top-level declaration in the
// candidate files and compares the exact source text, leading comments included.
// The only tolerated difference is a leading `export ` that the original lacked.
// Also lists any declaration in a candidate file that did not come from the
// original, and any non-declaration statement that is not an import or export.
import { createRequire } from "node:module"
import type tsTypes from "typescript"
import { readFileSync, existsSync } from "node:fs"
import { execFileSync } from "node:child_process"
const ts: typeof tsTypes = createRequire(process.cwd() + "/package.json")("typescript")
type Decl = { names: string[]; text: string; exported: boolean; bare: string }
function declsOf(path: string, text: string): { decls: Decl[]; other: string[] } {
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const decls: Decl[] = []
  const other: string[] = []
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) continue
    if (ts.isExportDeclaration(st)) { other.push("export-statement: " + st.getText().replace(/\s+/g, " ").slice(0, 100)); continue }
    let names: string[]
    if (ts.isVariableStatement(st)) names = st.declarationList.declarations.map((d) => d.name.getText())
    else if ((st as any).name) names = [(st as any).name.text]
    else { other.push("statement: " + st.getText().replace(/\s+/g, " ").slice(0, 100)); continue }
    // full text including leading comments, without leading blank lines
    const full = text.slice(st.getFullStart(), st.getEnd()).replace(/^\s*\n/, "").replace(/^\n+/, "")
    const own = st.getText()
    const exported = /^export\s/.test(own)
    // remove exactly one `export ` in front of the declaration keyword (after the leading comments)
    const lead = full.slice(0, full.length - own.length)
    const bare = exported ? lead + own.replace(/^export /, "") : full
    decls.push({ names, text: full, exported, bare })
  }
  return { decls, other }
}
function tokens(text: string): string {
  const sc = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, text)
  const out: string[] = []
  for (let k = sc.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = sc.scan()) {
    if (k === ts.SyntaxKind.WhitespaceTrivia || k === ts.SyntaxKind.NewLineTrivia) continue
    out.push(k + ":" + sc.getTokenText())
  }
  return out.join("")
}
let bad = 0
const report: string[] = []
for (const arg of process.argv.slice(3)) {
  const [origName, list] = arg.split("=")
  const base = `apps/merchant/src/${origName.includes("/") ? origName : "lib/" + origName}`
  const headPath = existsSync(base + ".tsx") || (() => { try { execFileSync("git", ["cat-file", "-e", `HEAD:${base}.tsx`], { stdio: "ignore" }); return true } catch { return false } })() ? base + ".tsx" : base + ".ts"
  const head = execFileSync("git", ["show", `HEAD:${headPath}`], { encoding: "utf8", maxBuffer: 1 << 26 })
  const saved = readFileSync(`${process.argv[2]}/${headPath.split("/").pop()}`, "utf8")
  if (head !== saved) { console.log(`!! saved copy of ${origName} differs from HEAD`); bad++ }
  const orig = declsOf(headPath, head)
  const candidates = list.split(",").map((c) => ({ path: c, ...declsOf(c, readFileSync(c, "utf8")) }))
  const claimed = new Map<string, Set<Decl>>(candidates.map((c) => [c.path, new Set()]))
  const perFile = new Map<string, { same: string[]; exportAdded: string[]; rewrapped: string[] }>()
  let identical = 0, exportAdded = 0, rewrapped = 0
  for (const d of orig.decls) {
    const hits = candidates.flatMap((c) => c.decls.filter((x) => x.names.join(",") === d.names.join(",")).map((x) => ({ c, x })))
    const key = d.names.join(",")
    if (hits.length !== 1) { bad++; console.log(`MISMATCH ${origName}: ${key} found ${hits.length} times (${hits.map((h) => h.c.path).join(", ")})`); continue }
    const { c, x } = hits[0]
    claimed.get(c.path)!.add(x)
    const e = perFile.get(c.path) ?? { same: [], exportAdded: [], rewrapped: [] }
    perFile.set(c.path, e)
    if (x.text === d.text) { identical++; e.same.push(key) }
    else if (!d.exported && x.exported && x.bare === d.text) { exportAdded++; e.exportAdded.push(key) }
    else if (!d.exported && x.exported && tokens(x.bare) === tokens(d.text)) { rewrapped++; e.rewrapped.push(key) }
    else if (d.exported && !x.exported) { bad++; console.log(`MISMATCH ${origName}: ${key} lost its export in ${c.path}`) }
    else { bad++; console.log(`MISMATCH ${origName}: ${key} text differs in ${c.path}`) }
  }
  for (const c of candidates) {
    for (const x of c.decls) if (!claimed.get(c.path)!.has(x)) report.push(`   extra declaration in ${c.path} (not from ${origName}): ${x.names.join(",")}`)
    for (const o of c.other) report.push(`   non-declaration statement in ${c.path}: ${o}`)
  }
  for (const o of orig.other) report.push(`   original ${origName} had: ${o}`)
  console.log(`${origName}: ${orig.decls.length} declarations at HEAD; ${identical} byte-identical, ${exportAdded} byte-identical apart from an added export, ${rewrapped} with an added export and re-wrapped by prettier (same tokens and comments)`)
  for (const [p, e] of perFile) {
    console.log(`   ${p}: ${e.same.length + e.exportAdded.length + e.rewrapped.length} declarations${e.exportAdded.length ? `; gained export: ${e.exportAdded.join(", ")}` : ""}${e.rewrapped.length ? `; gained export and re-wrapped: ${e.rewrapped.join(", ")}` : ""}`)
    if (process.env.VERBOSE) console.log(`      ${[...e.same, ...e.exportAdded, ...e.rewrapped].join(", ")}`)
  }
}
for (const r of report) console.log(r)
console.log(bad ? `${bad} PROBLEMS` : "no problems")
process.exit(bad ? 1 : 0)
