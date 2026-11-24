import { relative, resolve } from "node:path"
import ts from "typescript"

// Layering of packages/core/src, from docs/architecture/blueprint.md:
//
//   react/ -> sdk/ -> engine/ <- platform-web/, wallets/
//                       |             |
//                       +-> protocol/ <+        (pure rules, no I/O)
//
// A folder may import only from folders below it. Files outside these folders
// (not yet moved) are not checked themselves, but importing them from a
// layered folder is a violation.

export const LAYERS = [
  "protocol",
  "engine",
  "platform-web",
  "wallets",
  "react",
  "sdk",
  "testing",
] as const
export type Layer = (typeof LAYERS)[number]

export type BoundaryRule =
  | "protocol-imports-outside-protocol"
  | "protocol-direct-io"
  | "engine-imports-outside-protocol"
  | "engine-shop-merchant"
  | "platform-web-imports-above"
  | "wallets-imports-above"
  | "react-imports-below-sdk"
  | "sdk-imports-above"

export const BOUNDARY_RULES: Record<BoundaryRule, string> = {
  "protocol-imports-outside-protocol":
    "protocol/ imports nothing internal outside protocol/",
  "protocol-direct-io":
    "protocol/ uses no storage, network, browser, environment or React API",
  "engine-imports-outside-protocol": "engine/ imports protocol/ only",
  "engine-shop-merchant":
    "engine/shop and engine/merchant never import each other",
  "platform-web-imports-above":
    "platform-web/ imports engine/ports and protocol/ only",
  "wallets-imports-above": "wallets/ imports engine/ports and protocol/ only",
  "react-imports-below-sdk": "react/ imports sdk/, engine/ and protocol/ only",
  "sdk-imports-above": "sdk/ does not import react/",
}

export type BoundaryViolation = {
  rule: BoundaryRule
  /** Importing file, relative to the source root. */
  from: string
  line: number
  /** Imported file relative to the source root, or the I/O API used. */
  to: string
  /** The import is erased at compile time (`import type` and similar). */
  typeOnly: boolean
}

const normalize = (path: string) => path.replaceAll("\\", "/")

export function layerOf(path: string): Layer | undefined {
  const first = path.split("/")[0]
  return (LAYERS as readonly string[]).includes(first)
    ? (first as Layer)
    : undefined
}

const under = (path: string, folder: string) => path.startsWith(`${folder}/`)

/** The rule an import from `from` to `to` breaks, if any. Paths are relative to the source root. */
export function classifyImport(
  from: string,
  to: string
): BoundaryRule | undefined {
  const source = layerOf(from)
  if (!source) return undefined
  const target = layerOf(to)
  switch (source) {
    case "protocol":
      return target === "protocol"
        ? undefined
        : "protocol-imports-outside-protocol"
    case "engine":
      if (
        (under(from, "engine/shop") && under(to, "engine/merchant")) ||
        (under(from, "engine/merchant") && under(to, "engine/shop"))
      )
        return "engine-shop-merchant"
      return target === "protocol" || target === "engine"
        ? undefined
        : "engine-imports-outside-protocol"
    case "platform-web":
      return target === "protocol" ||
        target === "platform-web" ||
        under(to, "engine/ports")
        ? undefined
        : "platform-web-imports-above"
    case "wallets":
      return target === "protocol" ||
        target === "wallets" ||
        under(to, "engine/ports")
        ? undefined
        : "wallets-imports-above"
    case "react":
      return target === "protocol" ||
        target === "engine" ||
        target === "sdk" ||
        target === "react"
        ? undefined
        : "react-imports-below-sdk"
    case "sdk":
      return target === "react" || target === undefined
        ? "sdk-imports-above"
        : undefined
    case "testing":
      // The blueprint sets no rule for test support code.
      return undefined
  }
}

const IO_PACKAGES = [
  "dexie",
  "react",
  "react-dom",
  "@tanstack/react-query",
] as const
const IO_GLOBALS = new Set([
  "WebSocket",
  "fetch",
  "window",
  "document",
  "navigator",
  "localStorage",
  "sessionStorage",
  "indexedDB",
])

type ImportSite = { specifier: string; node: ts.Node; typeOnly: boolean }

function collectImportSites(source: ts.SourceFile): ImportSite[] {
  const sites: ImportSite[] = []
  const visit = (node: ts.Node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const clause = node.importClause
      const named =
        clause?.namedBindings && ts.isNamedImports(clause.namedBindings)
          ? clause.namedBindings.elements
          : undefined
      const typeOnly = Boolean(
        clause &&
        (clause.isTypeOnly ||
          (!clause.name &&
            named &&
            named.length > 0 &&
            named.every((element) => element.isTypeOnly)))
      )
      sites.push({ specifier: node.moduleSpecifier.text, node, typeOnly })
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const named =
        node.exportClause && ts.isNamedExports(node.exportClause)
          ? node.exportClause.elements
          : undefined
      const typeOnly =
        node.isTypeOnly ||
        Boolean(
          named &&
          named.length > 0 &&
          named.every((element) => element.isTypeOnly)
        )
      sites.push({ specifier: node.moduleSpecifier.text, node, typeOnly })
    } else if (
      ts.isCallExpression(node) &&
      node.arguments.length > 0 &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === "require"))
    ) {
      sites.push({
        specifier: (node.arguments[0] as ts.StringLiteralLike).text,
        node,
        typeOnly: false,
      })
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      sites.push({
        specifier: node.argument.literal.text,
        node,
        typeOnly: true,
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return sites
}

function insideTypeNode(node: ts.Node): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isTypeNode(current)) return !ts.isTypeQueryNode(current)
    if (ts.isStatement(current)) return false
  }
  return false
}

/**
 * Check every file of `program` under `sourceRoot` against the layering rules.
 * `program` must be the type-checked program of the package: global I/O names
 * are resolved through the checker so that a parameter called `fetch` is not
 * mistaken for the browser API.
 */
export function inspectBoundaries(
  program: ts.Program,
  sourceRoot: string
): BoundaryViolation[] {
  const root = resolve(sourceRoot)
  const checker = program.getTypeChecker()
  const options = program.getCompilerOptions()
  const violations: BoundaryViolation[] = []
  const toRelative = (file: string) => normalize(relative(root, file))

  for (const source of program.getSourceFiles()) {
    const from = toRelative(source.fileName)
    if (from.startsWith("..") || source.isDeclarationFile) continue
    const layer = layerOf(from)
    if (!layer) continue
    const lineOf = (node: ts.Node) =>
      source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1

    for (const site of collectImportSites(source)) {
      const resolved = ts.resolveModuleName(
        site.specifier,
        source.fileName,
        options,
        ts.sys
      ).resolvedModule
      const to =
        resolved && !resolved.isExternalLibraryImport
          ? toRelative(resolved.resolvedFileName)
          : undefined
      if (to && !to.startsWith("..")) {
        const rule = classifyImport(from, to)
        if (rule)
          violations.push({
            rule,
            from,
            to,
            line: lineOf(site.node),
            typeOnly: site.typeOnly,
          })
        if (layer === "protocol" && under(to, "db"))
          violations.push({
            rule: "protocol-direct-io",
            from,
            to: "db (Dexie)",
            line: lineOf(site.node),
            typeOnly: site.typeOnly,
          })
      } else if (layer === "protocol") {
        const io = IO_PACKAGES.find(
          (name) =>
            site.specifier === name || site.specifier.startsWith(`${name}/`)
        )
        if (io)
          violations.push({
            rule: "protocol-direct-io",
            from,
            to: io,
            line: lineOf(site.node),
            typeOnly: site.typeOnly,
          })
      }
    }

    if (layer !== "protocol") continue
    const visit = (node: ts.Node) => {
      if (
        ts.isPropertyAccessExpression(node) &&
        ts.isMetaProperty(node.expression) &&
        node.name.text === "env"
      )
        violations.push({
          rule: "protocol-direct-io",
          from,
          to: "import.meta.env",
          line: lineOf(node),
          typeOnly: false,
        })
      if (
        ts.isIdentifier(node) &&
        IO_GLOBALS.has(node.text) &&
        !insideTypeNode(node)
      ) {
        const parent = node.parent
        const isName =
          (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
          (ts.isPropertyAssignment(parent) && parent.name === node) ||
          ((ts.isPropertySignature(parent) ||
            ts.isPropertyDeclaration(parent) ||
            ts.isMethodSignature(parent) ||
            ts.isMethodDeclaration(parent) ||
            ts.isParameter(parent) ||
            ts.isVariableDeclaration(parent) ||
            ts.isBindingElement(parent) ||
            ts.isFunctionDeclaration(parent) ||
            ts.isImportSpecifier(parent) ||
            ts.isExportSpecifier(parent)) &&
            (parent.name === node ||
              (parent as { propertyName?: ts.Node }).propertyName === node))
        if (!isName) {
          const symbol = ts.isShorthandPropertyAssignment(parent)
            ? checker.getShorthandAssignmentValueSymbol(parent)
            : checker.getSymbolAtLocation(node)
          const declarations = symbol?.declarations ?? []
          const isGlobal =
            declarations.length === 0 ||
            declarations.every((declaration) =>
              program.isSourceFileDefaultLibrary(declaration.getSourceFile())
            )
          if (isGlobal)
            violations.push({
              rule: "protocol-direct-io",
              from,
              to: node.text,
              line: lineOf(node),
              typeOnly: false,
            })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  const seen = new Set<string>()
  return violations
    .filter((violation) => {
      const key = `${violation.rule}|${violation.from}|${violation.line}|${violation.to}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort(
      (a, b) =>
        a.rule.localeCompare(b.rule) ||
        a.from.localeCompare(b.from) ||
        a.line - b.line ||
        a.to.localeCompare(b.to)
    )
}
