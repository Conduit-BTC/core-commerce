import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  createPackageProgram,
  formatExports,
  listModuleExports,
  readEntryPoints,
} from "./api_snapshot"

// Usage: bun scripts/ci/check_api_snapshot.ts [--update]
//
// Two committed snapshots guard what the apps can see of @conduit-markets/core:
//   core_root.txt          every name exported by the root entry. Files may
//                          move inside core; this list may not change unless
//                          the change is intended and reviewed.
//   core_entry_points.txt  the other subpaths in the package `exports` map and
//                          the names each explicit one exports.

const packageName = "@conduit-markets/core"
const packageDir = "packages/core"
const snapshotDir = "scripts/ci/api_snapshot"
const rootSnapshotPath = join(snapshotDir, "core_root.txt")
const entryPointsSnapshotPath = join(snapshotDir, "core_entry_points.txt")

const update = process.argv.includes("--update")
const program = createPackageProgram(join(packageDir, "tsconfig.json"))
const entryPoints = readEntryPoints(join(packageDir, "package.json"))

const root = entryPoints.find((entry) => entry.subpath === ".")
if (!root?.target) throw new Error(`${packageName} has no root entry point`)
const rootSnapshot = formatExports(
  packageName,
  listModuleExports(program, join(packageDir, root.target))
)

const sections: string[] = []
const patterns: string[] = []
const blocked: string[] = []
for (const entry of entryPoints) {
  if (entry.subpath === ".") continue
  if (entry.target === null) blocked.push(entry.subpath)
  else if (entry.pattern) patterns.push(entry.subpath)
  else
    sections.push(
      formatExports(
        `${packageName}/${entry.subpath.slice(2)}`,
        listModuleExports(program, join(packageDir, entry.target))
      )
    )
}
const entryPointsSnapshot = [
  `# ${packageName}: entry points other than the root`,
  "",
  "# Subpath patterns (any matching source file is importable)",
  ...patterns.sort().map((subpath) => `pattern    ${subpath}`),
  "",
  "# Blocked subpaths",
  ...blocked.sort().map((subpath) => `blocked    ${subpath}`),
  "",
  ...sections,
].join("\n")

const problems: string[] = []
for (const [path, actual] of [
  [rootSnapshotPath, rootSnapshot],
  [entryPointsSnapshotPath, entryPointsSnapshot],
] as const) {
  if (update) {
    writeFileSync(path, actual)
    console.log(`Wrote ${path}`)
    continue
  }
  if (!existsSync(path)) {
    problems.push(`Missing snapshot ${path}`)
    continue
  }
  const expected = readFileSync(path, "utf8")
  if (expected === actual) continue
  const before = new Set(expected.split("\n"))
  const after = new Set(actual.split("\n"))
  const removed = [...before].filter((line) => !after.has(line))
  const added = [...after].filter((line) => !before.has(line))
  problems.push(
    [
      `${path} is out of date:`,
      ...removed.map((line) => `  - ${line}`),
      ...added.map((line) => `  + ${line}`),
      ...(removed.length + added.length === 0
        ? ["  (same lines, different order or section)"]
        : []),
    ].join("\n")
  )
}

for (const problem of problems) console.error(problem)
if (problems.length) {
  console.error(
    "Public API changed. If this is intended, run `bun run api:update` and commit the snapshot."
  )
  process.exitCode = 1
} else if (!update) {
  console.log(
    `Public API snapshot unchanged: ${rootSnapshot.split("\n").length - 3} root names, ${sections.length} other entry points, ${patterns.length} subpath patterns.`
  )
}
