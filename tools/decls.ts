// Usage (from the repo root): bun <this file> dump <out.json> | diff <before.json> <after.json>
// Fingerprints every top-level declaration of packages/core/src (text without
// whitespace, comments or a leading `export`). After a move-only change, every
// declaration must still exist somewhere with the same text; `diff` lists the
// ones that changed, disappeared or are new, and where each unchanged one moved.
import { createRequire } from "node:module"
import type tsTypes from "typescript"
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
const ROOT = process.cwd()
const ts: typeof tsTypes = createRequire(ROOT + "/package.json")("typescript")
const DIRS = ["packages/core/src", "packages/ui/src", "apps/market/src", "apps/merchant/src"]
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(p) }
  return out
}
// Inline and dynamic import("...") specifiers are import paths: a move changes them.
const squash = (s: string) => s.replace(/\bimport\(\s*["'][^"']+["']\s*\)/g, "import(<path>)").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*\n/g, "\n").replace(/\s+/g, "").replace(/,([)\]}])/g, "$1")
type D = { file: string; line: number; name: string; text: string; lines: number }
function scan(): D[] {
  const out: D[] = []
  for (const file of DIRS.flatMap((d) => walk(join(ROOT, d)))) {
    const src = readFileSync(file, "utf8")
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) || ts.isExportDeclaration(st) || ts.isExportAssignment(st)) continue
      let name = "<statement>"
      if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) name = st.name.text
      else if (ts.isVariableStatement(st)) name = st.declarationList.declarations.map((d) => d.name.getText()).join(",")
      let text = st.getText()
      text = text.replace(/^(export\s+)?(default\s+)?(declare\s+)?/, "")
      const s = sf.getLineAndCharacterOfPosition(st.getStart()).line, e = sf.getLineAndCharacterOfPosition(st.getEnd()).line
      out.push({ file: relative(ROOT, file), line: s + 1, name, text: squash(text), lines: e - s + 1 })
    }
  }
  return out
}
const [cmd, a, b] = process.argv.slice(2)
if (cmd === "dump") { const r = scan(); writeFileSync(a, JSON.stringify(r)); console.log(`${r.length} top-level declarations, ${r.reduce((x, y) => x + y.lines, 0)} lines`) }
else if (cmd === "diff") {
  const before: D[] = JSON.parse(readFileSync(a, "utf8")), after: D[] = JSON.parse(readFileSync(b, "utf8"))
  const idx = (xs: D[]) => { const m = new Map<string, D[]>(); for (const x of xs) m.set(x.text, [...(m.get(x.text) ?? []), x]); return m }
  const mb = idx(before), ma = idx(after)
  const gone: D[] = [], added: D[] = []; let moved = 0, movedLines = 0; const moves = new Map<string, number>()
  for (const [t, xs] of mb) {
    const ys = ma.get(t) ?? []
    if (ys.length < xs.length) gone.push(...xs.slice(ys.length))
    const bf = xs.map((x) => x.file).sort(), af = ys.map((y) => y.file).sort()
    for (let i = 0; i < Math.min(bf.length, af.length); i++) if (bf[i] !== af[i]) { moved++; movedLines += xs[0].lines; const k = `${bf[i]} -> ${af[i]}`; moves.set(k, (moves.get(k) ?? 0) + xs[0].lines) }
  }
  for (const [t, ys] of ma) { const xs = mb.get(t) ?? []; if (ys.length > xs.length) added.push(...ys.slice(xs.length)) }
  for (const [k, n] of [...moves].sort()) console.log(`moved unchanged: ${String(n).padStart(5)} lines  ${k}`)
  const byName = new Map<string, { g: D[]; n: D[] }>()
  for (const g of gone) { const e = byName.get(g.name) ?? { g: [], n: [] }; e.g.push(g); byName.set(g.name, e) }
  for (const n of added) { const e = byName.get(n.name) ?? { g: [], n: [] }; e.n.push(n); byName.set(n.name, e) }
  for (const [name, e] of [...byName].sort()) {
    if (e.g.length && e.n.length) console.log(`CHANGED  ${name}: ${e.g.map((x) => `${x.file}:${x.line} (${x.lines}L)`).join(", ")} -> ${e.n.map((x) => `${x.file}:${x.line} (${x.lines}L)`).join(", ")}`)
    else if (e.g.length) console.log(`GONE     ${name}: ${e.g.map((x) => `${x.file}:${x.line} (${x.lines}L)`).join(", ")}`)
    else console.log(`NEW      ${name}: ${e.n.map((x) => `${x.file}:${x.line} (${x.lines}L)`).join(", ")}`)
  }
  console.log(`\n${before.length} declarations before, ${after.length} after; ${moved} moved unchanged (${movedLines} lines); ${[...byName.values()].filter((e) => e.g.length && e.n.length).length} changed, ${[...byName.values()].filter((e) => e.g.length && !e.n.length).length} gone, ${[...byName.values()].filter((e) => !e.g.length && e.n.length).length} new.`)
}
