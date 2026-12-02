/**
 * Known issues batch 34 (owner decision D16, 2026-12-02): the deployment
 * profiles (deploy/pages-profiles.json, read by
 * scripts/vite/deployment_profile.ts and
 * scripts/ci/verify_deployment_artifacts.ts) mapped the template builds to
 * Conduit's live Cloudflare Pages projects. The repository is a template and
 * is not deployed to Pages, and Conduit's deployment is configured outside
 * it, so the file names no Pages project; a store fills in its own.
 */
import { describe, expect, it } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  loadPagesProfiles,
  resolveDeploymentProfile,
} from "../scripts/vite/deployment_profile"

const path = join(import.meta.dir, "../deploy/pages-profiles.json")

describe("the deployment profiles name no Cloudflare Pages project", () => {
  it("every app's project and staging project are empty (was: Conduit's live projects)", () => {
    const { apps } = loadPagesProfiles()
    expect(Object.keys(apps).sort()).toEqual(["template-sell", "template-shop"])
    for (const app of Object.values(apps)) {
      expect(app.cloudflareProject).toBeNull()
      expect(app.cloudflareStagingProject).toBeNull()
    }
    expect(readFileSync(path, "utf8")).not.toMatch(
      /conduit-(market|merchant)\b/
    )
  })

  it("the profiles still resolve as before", () => {
    for (const name of ["preview", "production", "staging"] as const)
      expect(
        resolveDeploymentProfile({ CONDUIT_DEPLOYMENT_PROFILE: name }).name
      ).toBe(name)
  })
})
