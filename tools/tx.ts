// Usage (from the repo root): bun <this file> dump <out.json> | diff <before.json> <after.json> | sites
// Fingerprints every Dexie transaction call and every direct use of the `db`
// handle so that a move can be shown to have left them unchanged.
import { createRequire } from "node:module"
import type tsTypes from "typescript"
const ts: typeof tsTypes = createRequire(process.cwd() + "/package.json")("typescript")
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
type TsNode = tsTypes.Node

const ROOT = process.cwd()
const DIRS = ["packages/core/src", "packages/ui/src", "apps/market/src", "apps/merchant/src"]

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(p)
  }
  return out
}
const squash = (s: string) =>
  s.replace(/\/\/[^\n]*\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, "").replace(/,([)\]}])/g, "$1")

type Tx = { file: string; line: number; fn: string; head: string; text: string }
type Site = { file: string; line: number; fn: string; expr: string; inTx: boolean }

function enclosing(node: TsNode): string {
  for (let c: TsNode | undefined = node.parent; c; c = c.parent) {
    if (ts.isFunctionDeclaration(c) && c.name && ts.isSourceFile(c.parent)) return c.name.text
    if (ts.isVariableStatement(c) && ts.isSourceFile(c.parent))
      return c.declarationList.declarations.map((d) => d.name.getText()).join(",")
    if (ts.isClassDeclaration(c) && c.name && ts.isSourceFile(c.parent)) return c.name.text
  }
  return "<module>"
}

function scan() {
  const txs: Tx[] = []
  const sites: Site[] = []
  for (const dir of DIRS)
    for (const file of walk(join(ROOT, dir))) {
      const text = readFileSync(file, "utf8")
      if (!/\bdb\b|transaction\(/.test(text)) continue
      const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
      const rel = relative(ROOT, file)
      // Is `db` an import binding of this file?
      let dbImported = false
      sf.forEachChild((n) => {
        if (ts.isImportDeclaration(n) && n.importClause?.namedBindings && ts.isNamedImports(n.importClause.namedBindings))
          for (const e of n.importClause.namedBindings.elements) if (e.name.text === "db" && !e.isTypeOnly && !n.importClause.isTypeOnly) dbImported = true
      })
      const isDbFile = /storage-dexie\/database\.ts$|src\/db\/index\.ts$/.test(rel)
      const visit = (node: TsNode, inTx: boolean) => {
        let nextInTx = inTx
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "transaction") {
          const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1
          const args = node.arguments
          const head = args.slice(0, -1).map((a) => squash(a.getText())).join(" | ")
          txs.push({ file: rel, line, fn: enclosing(node), head, text: squash(node.getText()) })
          nextInTx = true
        }
        if ((dbImported || isDbFile) && ts.isIdentifier(node) && node.text === "db") {
          const p = node.parent
          const isDecl = (ts.isImportSpecifier(p)) || ts.isExportSpecifier(p) || (ts.isVariableDeclaration(p) && p.name === node) || (ts.isPropertyAccessExpression(p) && p.name === node) || ts.isPropertyAssignment(p) && p.name === node || ts.isPropertySignature(p) || ts.isTypeNode(p)
          if (!isDecl) {
            let top: TsNode = node
            while (top.parent && (ts.isPropertyAccessExpression(top.parent) || ts.isCallExpression(top.parent))) top = top.parent
            const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1
            sites.push({ file: rel, line, fn: enclosing(node), expr: squash(top.getText()).slice(0, 200), inTx })
          }
        }
        node.forEachChild((c) => visit(c, nextInTx))
      }
      visit(sf, false)
    }
  return { txs, sites }
}


// Assignments inside a transaction callback to a variable declared outside it.
// Such a transaction cannot be extracted by passing the variable as a
// parameter: the assignment would no longer reach the caller.
function outerAssignments() {
  const out: { file: string; line: number; fn: string; name: string; text: string }[] = []
  for (const dir of DIRS)
    for (const file of walk(join(ROOT, dir))) {
      const text = readFileSync(file, "utf8")
      if (!/transaction\(/.test(text)) continue
      const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
      const rel = relative(ROOT, file)
      const visit = (node: TsNode) => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "transaction") {
          const cb = node.arguments[node.arguments.length - 1]
          if (cb && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb))) {
            const declared = new Set<string>()
            const collect = (n: TsNode) => {
              if (ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n)) {
                const names = (b: any) => { if (ts.isIdentifier(b)) declared.add(b.text); else b.elements?.forEach((e: any) => e.name && names(e.name)) }
                names(n.name)
              }
              if (ts.isFunctionDeclaration(n) && n.name) declared.add(n.name.text)
              n.forEachChild(collect)
            }
            collect(cb)
            const check = (n: TsNode) => {
              let target: TsNode | undefined
              if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) target = n.left
              if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) target = n.operand
              if (target && ts.isIdentifier(target) && !declared.has(target.text))
                out.push({ file: rel, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, fn: enclosing(n), name: target.text, text: n.getText().replace(/\s+/g, " ").slice(0, 100) })
              n.forEachChild(check)
            }
            check(cb)
          }
        }
        node.forEachChild(visit)
      }
      visit(sf)
    }
  return out
}

const [cmd, a, b] = process.argv.slice(2)
if (cmd === "dump") {
  const r = scan()
  writeFileSync(a, JSON.stringify(r, null, 1))
  console.log(`${r.txs.length} transaction calls, ${r.sites.length} db handle uses, in ${new Set([...r.txs, ...r.sites].map((x) => x.file)).size} files`)
} else if (cmd === "diff") {
  const before = JSON.parse(readFileSync(a, "utf8")), after = JSON.parse(readFileSync(b, "utf8"))
  const count = (xs: Tx[]) => { const m = new Map<string, Tx[]>(); for (const x of xs) m.set(x.text, [...(m.get(x.text) ?? []), x]); return m }
  const mb = count(before.txs), ma = count(after.txs)
  let changed = 0, moved = 0
  for (const [t, xs] of mb) {
    const ys = ma.get(t) ?? []
    if (ys.length !== xs.length) { changed++; console.log(`GONE/CHANGED (${xs.length} -> ${ys.length}): ${xs.map((x) => `${x.file}:${x.line} ${x.fn}`).join("; ")}\n   head: ${xs[0].head}`) }
    else for (let i = 0; i < xs.length; i++) if (!ys.some((y) => y.file === xs[i].file)) { moved++; console.log(`moved intact: ${xs[i].file}:${xs[i].line} ${xs[i].fn} -> ${ys.map((y) => `${y.file}:${y.line} ${y.fn}`).join("; ")}`) }
  }
  for (const [t, ys] of ma) if (!mb.has(t)) { changed++; console.log(`NEW/CHANGED: ${ys.map((y) => `${y.file}:${y.line} ${y.fn}`).join("; ")}\n   head: ${ys[0].head}`) }
  // db handle uses: compare multiset of (expr, inTx)
  const sc = (xs: Site[]) => { const m = new Map<string, number>(); for (const x of xs) { const k = `${x.inTx ? "tx" : "--"} ${x.expr}`; m.set(k, (m.get(k) ?? 0) + 1) } return m }
  const sb = sc(before.sites), sa = sc(after.sites); let siteDiff = 0
  for (const [k, n] of sb) if ((sa.get(k) ?? 0) !== n) { siteDiff++; console.log(`db use count ${n} -> ${sa.get(k) ?? 0}: ${k}`) }
  for (const [k, n] of sa) if (!sb.has(k)) { siteDiff++; console.log(`db use new x${n}: ${k}`) }
  console.log(`\ntransactions: ${before.txs.length} before, ${after.txs.length} after; ${moved} moved intact, ${changed} changed or new. db handle uses: ${before.sites.length} before, ${after.sites.length} after; ${siteDiff} differing expressions.`)
  process.exit(changed || siteDiff ? 1 : 0)
} else if (cmd === "sites") {
  const r = scan()
  const by = new Map<string, { tx: number; uses: number; fns: Set<string> }>()
  for (const t of r.txs) { const e = by.get(t.file) ?? { tx: 0, uses: 0, fns: new Set() }; e.tx++; e.fns.add(t.fn); by.set(t.file, e) }
  for (const s of r.sites) { const e = by.get(s.file) ?? { tx: 0, uses: 0, fns: new Set() }; e.uses++; e.fns.add(s.fn); by.set(s.file, e) }
  for (const [f, e] of [...by].sort()) console.log(`${f}  tx=${e.tx} dbUses=${e.uses} fns(${e.fns.size})=${[...e.fns].join(",").slice(0, 400)}`)
}
if (cmd === "assigns") {
  const r = outerAssignments()
  for (const x of r) console.log(`${x.file}:${x.line} in ${x.fn}: assigns outer \`${x.name}\`  ${x.text}`)
  console.log(`${r.length} assignments to outer variables inside transaction callbacks`)
}
