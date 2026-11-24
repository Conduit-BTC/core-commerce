// Lists source files no app, package entry point or template reaches (tests not counted as entries).
import { readFileSync, existsSync } from "node:fs"
import { collectRuntimeGraph } from "/home/exedev/github/conduit/core-commerce-analysis/core-commerce/scripts/ci/dependency_cycles.ts"
const graph = await collectRuntimeGraph()
const edges = new Map<string, string[]>()
for (const m of graph.modules) edges.set(m.source, m.dependencies.map((d) => d.resolved))
const entries = new Set<string>()
for (const app of ["market", "merchant"]) entries.add(`apps/${app}/src/main.tsx`)
for (const pkg of ["core", "ui"]) {
  const manifest = JSON.parse(readFileSync(`packages/${pkg}/package.json`, "utf8"))
  const walk = (v: any) => { if (typeof v === "string") { if (v.startsWith("./src/")) entries.add(`packages/${pkg}/${v.slice(2)}`) } else if (v && typeof v === "object") Object.values(v).forEach(walk) }
  walk(manifest.exports)
}
for (const e of [...entries]) if (!existsSync(e)) { console.log("missing entry", e); entries.delete(e) }
const seen = new Set<string>(); const stack = [...entries]
while (stack.length) { const s = stack.pop()!; if (seen.has(s)) continue; seen.add(s); for (const d of edges.get(s) ?? []) stack.push(d) }
const isTest = (s: string) => /(^|\/)tests?\/|\.test\.|\.spec\./.test(s)
const sources = graph.modules.map((m) => m.source).filter((s) => /^(apps|packages)\/[^/]+\/src\//.test(s) && /\.(ts|tsx)$/.test(s) && !isTest(s) && !s.endsWith(".d.ts"))
const testSeen = new Set<string>(); const tstack = graph.modules.map((m) => m.source).filter(isTest)
while (tstack.length) { const s = tstack.pop()!; if (testSeen.has(s)) continue; testSeen.add(s); for (const d of edges.get(s) ?? []) tstack.push(d) }
console.log("entries", entries.size, "modules", graph.modules.length, "reached", seen.size)
for (const s of sources.filter((s) => !seen.has(s)).sort()) {
  const lines = readFileSync(s, "utf8").split("\n").length
  console.log(`${testSeen.has(s) ? "tests-only" : "unused   "} ${String(lines).padStart(5)} ${s}`)
}
