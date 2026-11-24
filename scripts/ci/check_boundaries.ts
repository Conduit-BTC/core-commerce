import { createPackageProgram } from "./api_snapshot"
import {
  BOUNDARY_RULES,
  LAYERS,
  inspectBoundaries,
  layerOf,
  type BoundaryRule,
  type BoundaryViolation,
} from "./boundaries"

// Usage: bun scripts/ci/check_boundaries.ts [--enforce <folder>]... [--enforce-types] [--list]
//
// Report-only by default: prints a count per rule and exits 0.
//   --enforce <folder>  exit non-zero when a violation originates in <folder>,
//                       a path relative to packages/core/src such as
//                       `protocol` or `engine/shop`. May be repeated.
//   --enforce-types     enforced folders also fail on type-only imports. Off
//                       until the record types leave db/, schemas/ and types/
//                       (restructure map, step 5); they are counted and
//                       listed meanwhile.
//   --list              print every violation, not only the enforced ones.

const sourceRoot = "packages/core/src"
const args = process.argv.slice(2)
const enforced: string[] = []
let list = false
let enforceTypes = false
for (let index = 0; index < args.length; index++) {
  if (args[index] === "--list") list = true
  else if (args[index] === "--enforce-types") enforceTypes = true
  else if (args[index] === "--enforce") {
    const folder = args[++index]?.replace(/\/+$/, "")
    if (!folder || !layerOf(`${folder}/`))
      throw new Error(
        `--enforce requires a folder under one of: ${LAYERS.join(", ")}`
      )
    enforced.push(folder)
  } else throw new Error(`Unknown argument: ${args[index]}`)
}

const program = createPackageProgram("packages/core/tsconfig.json")
const violations = inspectBoundaries(program, sourceRoot)
const files = program
  .getSourceFiles()
  .filter((source) => !source.isDeclarationFile)
  .map((source) => source.fileName)
const perLayer = LAYERS.map((layer) => {
  const marker = `/${sourceRoot}/${layer}/`
  return `${layer} ${files.filter((file) => file.replaceAll("\\", "/").includes(marker)).length}`
})

const inEnforcedFolder = (violation: BoundaryViolation) =>
  enforced.some(
    (folder) =>
      violation.from === folder || violation.from.startsWith(`${folder}/`)
  )
const describe = (violation: BoundaryViolation) =>
  `  ${sourceRoot}/${violation.from}:${violation.line} -> ${violation.to}${violation.typeOnly ? " (type-only)" : ""}`

console.log(`Core boundary check. Files per layer: ${perLayer.join(", ")}.`)
for (const rule of Object.keys(BOUNDARY_RULES) as BoundaryRule[]) {
  const matching = violations.filter((violation) => violation.rule === rule)
  const typeOnly = matching.filter((violation) => violation.typeOnly).length
  console.log(
    `${String(matching.length).padStart(5)}  ${rule}: ${BOUNDARY_RULES[rule]}${typeOnly ? ` (${typeOnly} type-only)` : ""}`
  )
  if (list) for (const violation of matching) console.log(describe(violation))
}

const inEnforced = violations.filter(inEnforcedFolder)
const failures = inEnforced.filter(
  (violation) => enforceTypes || !violation.typeOnly
)
const tolerated = inEnforced.filter(
  (violation) => !failures.includes(violation)
)
if (enforced.length === 0) {
  console.log(
    `${violations.length} violations in total. Report only: nothing is enforced.`
  )
} else if (failures.length === 0) {
  console.log(
    `${violations.length} violations in total. Enforced folders (${enforced.join(", ")}): no runtime violations${tolerated.length ? `, ${tolerated.length} type-only imports still to remove` : ""}.`
  )
  if (!list) for (const violation of tolerated) console.log(describe(violation))
} else {
  console.error(
    `${failures.length} violations in enforced folders (${enforced.join(", ")}):`
  )
  for (const violation of failures)
    console.error(`${violation.rule}\n${describe(violation)}`)
  process.exitCode = 1
}
