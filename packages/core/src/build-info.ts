export interface ConduitBuildInfo {
  appVersion: string
  commitSha: string | null
  shortCommitSha: string | null
  branch: string | null
  buildTime: string | null
  sourceUrl: string
  releaseChannel: string
  deploymentProfile: string
  publicConfigDigest: string | null
  publicFeatures: {
    dmCompatibilityOrderRoutingEnabled: boolean
    localKeySignerEnabled: boolean
  }
}

function clean(value: string | undefined): string | null {
  const next = value?.trim()
  return next ? next : null
}

export function normalizeRepositoryUrl(sourceUrl: string): string {
  return sourceUrl.replace(/\.git$/, "").replace(/\/$/, "")
}

export function getCommitUrl(
  info: Pick<ConduitBuildInfo, "commitSha" | "sourceUrl">
): string | null {
  if (!info.commitSha || !info.sourceUrl) return null
  return `${normalizeRepositoryUrl(info.sourceUrl)}/commit/${info.commitSha}`
}

export const conduitBuildInfo: ConduitBuildInfo = Object.freeze({
  appVersion: clean(import.meta.env.VITE_APP_VERSION) ?? "0.0.0",
  commitSha: clean(import.meta.env.VITE_BUILD_COMMIT),
  shortCommitSha:
    clean(import.meta.env.VITE_BUILD_COMMIT)?.slice(0, 12) ?? null,
  branch: clean(import.meta.env.VITE_BUILD_BRANCH),
  buildTime: clean(import.meta.env.VITE_BUILD_TIME),
  // The app's source repository; "" when the build names none.
  sourceUrl: clean(import.meta.env.VITE_SOURCE_URL) ?? "",
  releaseChannel: clean(import.meta.env.VITE_RELEASE_CHANNEL) ?? "unknown",
  deploymentProfile:
    clean(import.meta.env.VITE_DEPLOYMENT_PROFILE) ?? "unknown",
  publicConfigDigest: clean(import.meta.env.VITE_PUBLIC_CONFIG_DIGEST),
  publicFeatures: Object.freeze({
    localKeySignerEnabled:
      import.meta.env?.VITE_ENABLE_LOCAL_KEY_SIGNER !== "false",
    dmCompatibilityOrderRoutingEnabled: ["1", "true", "on"].includes(
      (import.meta.env.VITE_DM_BOOTSTRAP_WRITES ?? "").trim().toLowerCase()
    ),
  }),
})
