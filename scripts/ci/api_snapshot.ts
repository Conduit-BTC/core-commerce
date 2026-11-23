import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import ts from "typescript"

export type ExportKind = "value" | "type" | "value+type"
export type ExportedName = { name: string; kind: ExportKind }
export type EntryPoint = {
  /** Subpath as written in the `exports` map, for example `./pricing`. */
  subpath: string
  /** `null` for a blocked subpath, otherwise the mapped source file. */
  target: string | null
  pattern: boolean
}

const VALUE_FLAGS = ts.SymbolFlags.Value
const TYPE_FLAGS = ts.SymbolFlags.Type | ts.SymbolFlags.Namespace

/** Read the `exports` map of a package manifest in declaration order. */
export function readEntryPoints(manifestPath: string): EntryPoint[] {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    exports?: Record<string, string | null | { default?: unknown }>
  }
  return Object.entries(manifest.exports ?? {}).map(([subpath, entry]) => {
    // A conditional entry maps a built file under a named condition and the
    // source file under `default`; the snapshot describes the source.
    const target =
      entry !== null && typeof entry === "object" ? entry.default : entry
    if (target !== null && typeof target !== "string")
      throw new Error(`Unsupported conditional export for ${subpath}`)
    return { subpath, target, pattern: subpath.includes("*") }
  })
}

export function createPackageProgram(tsconfigPath: string): ts.Program {
  const config = ts.readConfigFile(tsconfigPath, ts.sys.readFile)
  if (config.error) throw new Error(`Cannot read ${tsconfigPath}`)
  const parsed = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    dirname(resolve(tsconfigPath)),
    undefined,
    resolve(tsconfigPath)
  )
  if (parsed.errors.length) throw new Error(`Invalid ${tsconfigPath}`)
  return ts.createProgram({
    rootNames: parsed.fileNames,
    options: { ...parsed.options, noEmit: true },
  })
}

/**
 * Every name a module exports, sorted, each marked as a runtime value, a type
 * or both. Re-exports and `export *` are followed to the declaration.
 */
export function listModuleExports(
  program: ts.Program,
  file: string
): ExportedName[] {
  const checker = program.getTypeChecker()
  const source = program.getSourceFile(resolve(file))
  if (!source)
    throw new Error(`Entry point is not part of the program: ${file}`)
  const moduleSymbol = checker.getSymbolAtLocation(source)
  if (!moduleSymbol) throw new Error(`Entry point is not a module: ${file}`)
  const names: ExportedName[] = []
  for (const exported of checker.getExportsOfModule(moduleSymbol)) {
    const target =
      exported.flags & ts.SymbolFlags.Alias
        ? checker.getAliasedSymbol(exported)
        : exported
    if (target === checker.getUnknownSymbol?.() || !target.flags)
      throw new Error(`Unresolved export ${exported.name} in ${file}`)
    // `export type { X }` exports only the type side of a value declaration.
    const typeOnly = Boolean(checker.getTypeOnlyAliasDeclaration?.(exported))
    const isValue = !typeOnly && Boolean(target.flags & VALUE_FLAGS)
    const isType = Boolean(target.flags & TYPE_FLAGS)
    if (!isValue && !isType)
      throw new Error(`Export ${exported.name} in ${file} has no meaning`)
    names.push({
      name: exported.name,
      kind: isValue && isType ? "value+type" : isValue ? "value" : "type",
    })
  }
  return names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

export function formatExports(
  title: string,
  names: readonly ExportedName[]
): string {
  const count = (kind: ExportKind) =>
    names.filter((entry) => entry.kind === kind).length
  return [
    `# ${title}`,
    `# ${names.length} names: ${count("value")} value, ${count("type")} type, ${count("value+type")} value+type`,
    ...names.map((entry) => `${entry.kind.padEnd(10)} ${entry.name}`),
    "",
  ].join("\n")
}
