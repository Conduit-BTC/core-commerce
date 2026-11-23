import { execSync } from "node:child_process"
import { readFileSync } from "node:fs"
type D = { file: string; line: number; name: string; text: string; lines: number }
const ds: D[] = JSON.parse(readFileSync(process.argv[2], "utf8"))
const names = process.argv.slice(3)
const cache = new Map<string, string[]>()
const src = (f: string) => { if (!cache.has(f)) cache.set(f, execSync(`git show HEAD:${f}`, { encoding: "utf8", maxBuffer: 1 << 26 }).split("\n")); return cache.get(f)! }
for (const n of names) {
  const groups = new Map<string, D[]>()
  for (const d of ds.filter((x) => x.name === n)) groups.set(d.text, [...(groups.get(d.text) ?? []), d])
  console.log(`######## ${n}`)
  for (const [, g] of groups) { const d = g[0]; console.log(`-- ${g.map((x) => x.file.replace("packages/core/src/", "") + ":" + x.line).join(" + ")}`); console.log(src(d.file).slice(d.line - 1, d.line - 1 + Math.min(d.lines, Number(process.env.MAXL ?? 30))).join("\n")) }
}
