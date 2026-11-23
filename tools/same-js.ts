// Usage (from the repo root): bun <this file> <file>...   Compares the JavaScript that HEAD's
// version and the working-tree version of each file compile to (types and formatting removed).
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
let bad = 0
for (const f of process.argv.slice(2)) {
  const loader = f.endsWith("x") ? "tsx" : "ts"
  const t = new Bun.Transpiler({ loader, minifyWhitespace: true, trimUnusedImports: false })
  const head = execFileSync("git", ["show", `HEAD:${f}`], { encoding: "utf8", maxBuffer: 1 << 26 })
  const a = t.transformSync(head), b = t.transformSync(readFileSync(f, "utf8"))
  console.log(a === b ? "same JS  " : "DIFFERENT", f, `(${a.length} bytes)`)
  if (a !== b) bad++
}
process.exit(bad ? 1 : 0)
