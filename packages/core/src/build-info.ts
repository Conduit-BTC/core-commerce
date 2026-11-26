import { config, type ConduitConfig } from "./config"
import { normalizeRepositoryUrl } from "./protocol/kernel/format"

/** The build the app runs, as its configuration names it (`build`). */
export type ConduitBuildInfo = ConduitConfig["build"]

export function getCommitUrl(
  info: Pick<ConduitBuildInfo, "commitSha" | "sourceUrl">
): string | null {
  if (!info.commitSha || !info.sourceUrl) return null
  return `${normalizeRepositoryUrl(info.sourceUrl)}/commit/${info.commitSha}`
}

// Every key of ConduitBuildInfo. The `satisfies` makes a missing or extra key
// a compile error.
const BUILD_INFO_KEYS = Object.keys({
  appVersion: true,
  commitSha: true,
  shortCommitSha: true,
  branch: true,
  buildTime: true,
  sourceUrl: true,
  releaseChannel: true,
  deploymentProfile: true,
  publicConfigDigest: true,
  publicFeatures: true,
} satisfies Record<keyof ConduitBuildInfo, true>) as (keyof ConduitBuildInfo)[]

/**
 * The build the app runs: `config.build`, read when a property is read (the
 * About page, a bug report), so never before `configure`.
 */
export const conduitBuildInfo: ConduitBuildInfo = Object.freeze(
  Object.defineProperties(
    {},
    Object.fromEntries(
      BUILD_INFO_KEYS.map((key) => [
        key,
        { enumerable: true, get: () => config.build[key] },
      ])
    )
  ) as ConduitBuildInfo
)
