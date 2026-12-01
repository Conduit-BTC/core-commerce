// Builds Conduit's two apps on demand: writes them with make_apps.ts into
// apps/ at the repository root, where their configs expect to sit (they
// import ../../packages and ../../scripts), gives each the dependencies
// installed for its template (the manifests list the same ones; only the
// package name differs) and runs the app's own build. apps/ is generated and
// ignored by git; it must be absent or empty. Core and the component kit must
// be built first: an app build stops when packages/core/dist is missing.
//
// Usage: bun install && bun run build:packages && bun run conduit:build
//        (set CONDUIT_DEPLOYMENT_PROFILE as for `bun run build`)
// Output: apps/market/dist and apps/merchant/dist.
import { readFileSync, symlinkSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { CONDUIT_APPS, makeConduitApps } from "./make_apps"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const out = join(repo, "apps")

const dependencies = (path: string) => {
  const manifest = JSON.parse(readFileSync(join(repo, path), "utf8")) as {
    dependencies?: unknown
    devDependencies?: unknown
  }
  return JSON.stringify([manifest.dependencies, manifest.devDependencies])
}
for (const app of CONDUIT_APPS)
  if (
    dependencies(`${app.overlay}/package.json`) !==
    dependencies(`${app.template}/package.json`)
  ) {
    console.error(
      `${app.overlay}/package.json lists other dependencies than ${app.template}/package.json; install them for apps/${app.name} instead.`
    )
    process.exit(1)
  }

makeConduitApps(out)
for (const app of CONDUIT_APPS) {
  const dir = join(out, app.name)
  symlinkSync(
    relative(dir, join(repo, app.template, "node_modules")),
    join(dir, "node_modules"),
    "dir"
  )
  console.log(`apps/${app.name}: ${app.template} + ${app.overlay}, building`)
  const build = spawnSync("bun", ["run", "build"], {
    cwd: dir,
    stdio: "inherit",
  })
  if (build.status !== 0) process.exit(build.status ?? 1)
}
console.log("conduit:build: apps/market/dist and apps/merchant/dist written.")
