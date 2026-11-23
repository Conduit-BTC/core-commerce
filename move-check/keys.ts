// Lists, for the 14 files at HEAD and for the files that now hold their code: every string
// literal that names a browser storage key (declared in a *KEY* constant or starting "conduit:"),
// which Storage object each declaration touches, and every Dexie table reached through `db`.
import { createRequire } from "node:module"
import type tsTypes from "typescript"
import { readFileSync, existsSync } from "node:fs"
const ts: typeof tsTypes = createRequire(process.cwd() + "/package.json")("typescript")
const map: Record<string, string[]> = JSON.parse(readFileSync(process.argv[3], "utf8"))
const origDir = process.argv[2]
// Optional: { "<orig name>": { "<storage-dexie file>": { "<extracted function>": "<function it was extracted from>" } } }.
// Only the named functions of those files are read, and their database uses are attributed to the original function.
const extracted: Record<string, Record<string, Record<string, string>>> = process.argv[4] ? JSON.parse(readFileSync(process.argv[4], "utf8")) : {}
function scan(path: string, text: string, only?: Record<string, string>) {
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const keys: string[] = [], storages: string[] = [], tables: string[] = [], txs: string[] = []
  const top0 = (n: tsTypes.Node) => { let c = n; while (c.parent && !ts.isSourceFile(c.parent)) c = c.parent; return ts.isVariableStatement(c) ? c.declarationList.declarations.map((d) => d.name.getText()).join(",") : ((c as any).name?.text ?? "?") }
  const top = (n: tsTypes.Node) => (only ? only[top0(n)] : top0(n))
  const visit = (n: tsTypes.Node) => {
    if (only && n.parent && ts.isSourceFile(n.parent) && !(top0(n) in only)) return
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isStringLiteral(n.initializer) && (/KEY|RECORD_ID/.test(n.name.getText()) || n.initializer.text.startsWith("conduit:"))) keys.push(`${n.name.getText()} = ${JSON.stringify(n.initializer.text)}`)
    else if (ts.isStringLiteral(n) && n.text.startsWith("conduit:") && !(ts.isVariableDeclaration(n.parent) && n.parent.initializer === n)) keys.push(`(inline) ${JSON.stringify(n.text)}`)
    if (ts.isPropertyAccessExpression(n) && ["localStorage", "sessionStorage"].includes(n.name.text)) storages.push(`${top(n)}: ${n.getText()}`)
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "db") {
      if (n.name.text === "transaction") { const call = n.parent as tsTypes.CallExpression; txs.push(`${top(n)}: db.transaction(${call.arguments.slice(0, -1).map((a) => a.getText()).join(", ")}, ...)`) }
      else tables.push(`${top(n)}: db.${n.name.text}.${(n.parent as any).name?.text ?? "?"}`)
    }
    n.forEachChild(visit)
  }
  visit(sf)
  return { keys, storages, tables, txs }
}
let bad = 0
for (const [name, files] of Object.entries(map)) {
  const ob = `${origDir}/${name.split("/").pop()}`
  const a = scan(name, readFileSync(existsSync(ob + ".ts") ? ob + ".ts" : ob + ".tsx", "utf8"))
  const b = { keys: [] as string[], storages: [] as string[], tables: [] as string[], txs: [] as string[] }
  const where: Record<string, string> = {}
  const sources: [string, Record<string, string> | undefined][] = [...files.map((f) => [f, undefined] as [string, undefined]), ...Object.entries(extracted[name] ?? {})]
  for (const [f, only] of sources) { const r = scan(f, readFileSync(f, "utf8"), only); for (const k of ["keys", "storages", "tables", "txs"] as const) for (const v of r[k]) { b[k].push(v); where[`${k}:${v}`] = f.replace("packages/core/src/", "core:").replace("apps/merchant/src/", "app:") + (only ? ` (in ${Object.entries(only).filter(([, o]) => v.startsWith(o + ":")).map(([n]) => n).join("/")})` : "") } }
  const same = (["keys", "storages", "tables", "txs"] as const).every((k) => JSON.stringify([...a[k]].sort()) === JSON.stringify([...b[k]].sort()))
  if (!same) bad++
  if (a.keys.length + a.storages.length + a.tables.length + a.txs.length === 0) continue
  console.log(`${name}: ${same ? "same at HEAD and now" : "DIFFERENT"}`)
  for (const k of a.keys) console.log(`   key   ${k}   -> ${where[`keys:${k}`]}`)
  const st = new Map<string, string[]>()
  for (const s of a.storages) { const [fn, expr] = s.split(": "); st.set(expr, [...(st.get(expr) ?? []), fn]) }
  for (const [expr, fns] of st) console.log(`   uses  ${expr} in ${[...new Set(fns)].join(", ")}`)
  for (const t of a.txs) console.log(`   tx    ${t}   -> ${where[`txs:${t}`]}`)
  const tb = new Map<string, number>()
  for (const t of a.tables) tb.set(t, (tb.get(t) ?? 0) + 1)
  for (const [t, n] of tb) console.log(`   table ${t} x${n}   -> ${where[`tables:${t}`]}`)
}
console.log(bad ? `${bad} files differ` : "no storage key, Storage object, table or transaction head differs")
