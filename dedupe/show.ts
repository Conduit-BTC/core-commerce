import { readFileSync } from "node:fs"
type D = { file: string; line: number; name: string; text: string; lines: number }
const ds: D[] = JSON.parse(readFileSync(process.argv[2], "utf8"))
const names = new Set(process.argv.slice(3))
const seen = new Set<string>()
for (const d of ds) {
  if (!names.has(d.name)) continue
  const k = d.name + "\0" + d.text
  const copies = ds.filter((x) => x.name === d.name && x.text === d.text)
  if (seen.has(k)) continue; seen.add(k)
  const src = readFileSync(d.file, "utf8").split("\n").slice(d.line - 1, d.line - 1 + d.lines).join("\n")
  console.log(`### ${d.name} x${copies.length}: ${copies.map((c) => c.file.replace("packages/core/src/", "") + ":" + c.line).join("  ")}\n${src}\n`)
}
