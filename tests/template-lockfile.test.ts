/**
 * Known issues batch 34 (owner decision D15, 2026-12-02): a project made
 * from a template installed without a lockfile, so a package released after
 * CI ran could change what a new shop installs. Each template now keeps the
 * generated project's lockfile (templates/<id>/standalone/bun.lock, written
 * by `bun run template:lock`); the generator copies it into the project and
 * `bun run template:check` installs with --frozen-lockfile, so a new project
 * installs exactly what the check built.
 *
 * This test needs no install or network: it checks that each lockfile still
 * describes the project the generator writes today (its package.json and
 * core's dependencies), so a dependency change without a lockfile refresh
 * fails here as well as in `template:check`.
 *
 * The project depends on @conduit-markets/core at packages/core's version
 * from the npm registry. Until that version is published, `template:lock`
 * locks it from the packed tarball (file:./core-<version>.tgz); once it is
 * published, `template:lock` locks it from the registry.
 */
import { describe, expect, it } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import {
  CORE_PACKAGE,
  LOCKFILE,
  standaloneManifest,
  TEMPLATES,
} from "../scripts/templates/template_project"

const repo = join(import.meta.dir, "..")

type Lockfile = {
  workspaces: Record<
    string,
    { dependencies?: Record<string, string> } & Record<string, unknown>
  >
  packages: Record<string, unknown[]>
}

describe("each template ships its generated project's lockfile", () => {
  for (const spec of Object.values(TEMPLATES)) {
    it(`${spec.title}: the lockfile matches the generated package.json and core`, () => {
      const path = join(repo, spec.standalone, LOCKFILE)
      expect(existsSync(path)).toBe(true)
      const text = readFileSync(path, "utf8")
      // bun.lock is JSON with trailing commas; Bun.JSONC is not in the Bun
      // CI runs (1.3.5), so drop the trailing commas and parse it as JSON.
      const lock = JSON.parse(text.replace(/,(\s*[}\]])/g, "$1")) as Lockfile
      const manifest = standaloneManifest(spec)
      const core = JSON.parse(
        readFileSync(join(repo, "packages/core/package.json"), "utf8")
      ) as Record<string, unknown>
      const dependencies = manifest.dependencies as Record<string, string>
      expect(dependencies[CORE_PACKAGE]).toBe(core.version as string)

      // Core is locked from the registry, or from the packed tarball of the
      // same version before it is published.
      const tarball = `file:./core-${core.version}.tgz`
      const lockedSpec =
        lock.workspaces[""]?.dependencies?.[CORE_PACKAGE] ?? "(missing)"
      expect([core.version, tarball]).toContain(lockedSpec)
      const fromTarball = lockedSpec === tarball

      // The project itself, with no workspaces of the repository.
      expect(Object.keys(lock.workspaces)).toEqual([""])
      expect(lock.workspaces[""]).toEqual({
        name: spec.packageName,
        dependencies: { ...dependencies, [CORE_PACKAGE]: lockedSpec },
        devDependencies: manifest.devDependencies,
      })
      expect(text).not.toContain("workspace:")

      // Core, with core's own dependencies.
      const [id, ...rest] = lock.packages[CORE_PACKAGE]!
      expect(id).toBe(
        fromTarball
          ? `${CORE_PACKAGE}@./core-${core.version}.tgz`
          : `${CORE_PACKAGE}@${core.version}`
      )
      expect(rest.find((item) => typeof item === "object")).toMatchObject({
        dependencies: core.dependencies,
        peerDependencies: core.peerDependencies,
      })
    })
  }
})
