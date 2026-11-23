// Usage (repo root): bun imports-only.ts <file>...  For each file modified in place,
// compares HEAD and working tree with all import declarations removed. The rest must be byte-identical.
import { createRequire } from "node:module"
import type tsTypes from "typescript"
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
const ts: typeof tsTypes = createRequire(process.cwd() + "/package.json")("typescript")
function body(path: string, text: string) {
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  let out = ""; let pos = 0; const imports: string[] = []
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) { out += text.slice(pos, st.getFullStart()); pos = st.getEnd(); imports.push(st.getText().replace(/\s+/g, " ")) }
  }
  out += text.slice(pos)
  return { rest: out.replace(/^\s+/, "").replace(/\n{2,}/g, "\n\n"), imports }
}
let bad = 0
for (const f of process.argv.slice(2)) {
  const head = execFileSync("git", ["show", `HEAD:${f}`], { encoding: "utf8", maxBuffer: 1 << 26 })
  const a = body(f, head), b = body(f, readFileSync(f, "utf8"))
  // leading comments of a removed import stay in `rest`; compare exactly
  const same = a.rest === b.rest
  console.log(same ? "imports only" : "OTHER CHANGES", f, `(${a.imports.length} -> ${b.imports.length} import statements)`)
  if (!same) bad++
}
process.exit(bad ? 1 : 0)
