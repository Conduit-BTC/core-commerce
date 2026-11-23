import { readFileSync } from "node:fs"
type D = { file: string; line: number; name: string; text: string; lines: number }
const ds: D[] = JSON.parse(readFileSync(process.argv[2], "utf8"))
const byName = new Map<string, D[]>()
for (const d of ds) { if (d.name === "<statement>") continue; byName.set(d.name, [...(byName.get(d.name) ?? []), d]) }
const same: string[] = [], diff: string[] = []
for (const [n, xs] of [...byName].sort()) {
  if (xs.length < 2) continue
  const groups = new Map<string, D[]>()
  for (const x of xs) groups.set(x.text, [...(groups.get(x.text) ?? []), x])
  for (const [, g] of groups) if (g.length > 1) same.push(`SAME ${n} (${g[0].lines}L): ${g.map((x) => `${x.file}:${x.line}`).join(" ")}`)
  if (groups.size > 1) diff.push(`DIFF ${n}: ${[...groups.values()].map((g) => g.map((x) => `${x.file}:${x.line}`).join("+")).join(" | ")}`)
}
console.log(same.join("\n")); console.log("----"); console.log(diff.join("\n"))
