// Usage (repo root): bun reach.ts <out.json>
// For each entry, walk runtime imports (what a TS-to-JS transpiler keeps: imports
// used only as types are elided, `import type` / `export type` dropped) through
// first-party sources, resolving with the TypeScript module resolver and each
// project's tsconfig paths. Records the reachable files under packages/core/src.
import { createRequire } from "node:module"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { relative, resolve } from "node:path"
const ts = createRequire(process.cwd() + "/package.json")("typescript") as typeof import("typescript")
const root = process.cwd()
const entries: Record<string, { entry: string; tsconfig: string }> = {
  market: { entry: "apps/market/src/main.tsx", tsconfig: "apps/market/tsconfig.json" },
  merchant: { entry: "apps/merchant/src/main.tsx", tsconfig: "apps/merchant/tsconfig.json" },
  "ui-workbench": { entry: "packages/ui/workbench/main.tsx", tsconfig: "apps/market/tsconfig.json" },
}
const firstParty = (f: string) => f.startsWith(root + "/") && !f.includes("/node_modules/")
const out: Record<string, string[]> = {}
for (const [name, { entry, tsconfig }] of Object.entries(entries)) {
  const cfg = ts.readConfigFile(tsconfig, ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, resolve(tsconfig, ".."))
  const opts = parsed.options
  const host = ts.createCompilerHost(opts)
  const cache = ts.createModuleResolutionCache(root, (s) => s, opts)
  const seen = new Set<string>()
  const queue = [resolve(entry)]
  while (queue.length) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    if (!/\.(ts|tsx|mts)$/.test(file) || file.endsWith(".d.ts")) continue
    // Inside a project, "@/..." maps to that project's src. Use the tsconfig of the file's own project.
    let fileOpts = opts
    const m = /^(apps\/[^/]+|packages\/[^/]+)\//.exec(relative(root, file))
    if (m && existsSync(m[1] + "/tsconfig.json")) {
      const c = ts.readConfigFile(m[1] + "/tsconfig.json", ts.sys.readFile)
      const p = ts.parseJsonConfigFileContent(c.config, ts.sys, resolve(m[1]))
      fileOpts = { ...p.options, paths: { ...opts.paths, ...p.options.paths }, pathsBasePath: undefined } as any
      // keep @conduit/* paths from the app config, @/* from the file's own project
      fileOpts = { ...opts, paths: { ...opts.paths, "@/*": [resolve(m[1], "src") + "/*"] } }
    }
    const js = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.Preserve, isolatedModules: true, verbatimModuleSyntax: false },
    }).outputText
    const sf = ts.createSourceFile(file + ".js", js, ts.ScriptTarget.Latest, false, ts.ScriptKind.JSX)
    const specs: string[] = []
    const visit = (n: any) => {
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) specs.push(n.moduleSpecifier.text)
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) specs.push(n.arguments[0].text)
      ts.forEachChild(n, visit)
    }
    visit(sf)
    for (const spec of specs) {
      if (/\.(css|svg|png|jpe?g|webp|ico)(\?|$)/.test(spec) || spec.startsWith("virtual:")) continue
      const r = ts.resolveModuleName(spec, file, fileOpts, host, cache).resolvedModule
      if (r && firstParty(r.resolvedFileName)) queue.push(r.resolvedFileName)
      else if (!r && (spec.startsWith(".") || spec.startsWith("@/") || spec.startsWith("@conduit"))) console.error(`unresolved ${relative(root, file)} -> ${spec}`)
    }
  }
  out[name] = [...seen].map((f) => relative(root, f)).filter((f) => f.startsWith("packages/core/src/")).sort()
  console.log(`${name}: ${seen.size} first-party modules, ${out[name].length} in core`)
}
writeFileSync(process.argv[2], JSON.stringify(out, null, 1))
