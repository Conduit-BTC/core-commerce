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
 * describes the project the generator writes today (its package.json and the
 * vendored core's dependencies), so a dependency change without a lockfile
 * refresh fails here as well as in `template:check`.
 */
import { describe, expect, it } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import {
  LOCKFILE,
  standaloneManifest,
  TEMPLATES,
} from "../scripts/templates/template_project"

const repo = join(import.meta.dir, "..")

type Lockfile = {
  workspaces: Record<string, Record<string, unknown>>
  packages: Record<string, unknown[]>
}

describe("each template ships its generated project's lockfile", () => {
  for (const spec of Object.values(TEMPLATES)) {
    it(`${spec.title}: the lockfile matches the generated package.json and the vendored core`, () => {
      const path = join(repo, spec.standalone, LOCKFILE)
      expect(existsSync(path)).toBe(true)
      const text = readFileSync(path, "utf8")
      // bun.lock is JSON with trailing commas; Bun.JSONC is not in the Bun
      // CI runs (1.3.5), so drop the trailing commas and parse it as JSON.
      const lock = JSON.parse(text.replace(/,(\s*[}\]])/g, "$1")) as Lockfile
      const manifest = standaloneManifest(spec)

      // The project itself, with no workspaces of the repository.
      expect(Object.keys(lock.workspaces)).toEqual([""])
      expect(lock.workspaces[""]).toEqual({
        name: spec.packageName,
        dependencies: manifest.dependencies,
        devDependencies: manifest.devDependencies,
      })
      expect(text).not.toContain("workspace:")

      // The vendored core, with core's own dependencies.
      const core = JSON.parse(
        readFileSync(join(repo, "packages/core/package.json"), "utf8")
      ) as Record<string, unknown>
      const [id, details] = lock.packages["@conduit/core"]!
      expect(id).toBe("@conduit/core@file:vendor/conduit-core")
      expect(details).toMatchObject({
        dependencies: core.dependencies,
        peerDependencies: core.peerDependencies,
      })
    })
  }
})
