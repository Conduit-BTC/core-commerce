import {
  conduitBuildInfo,
  getCommitUrl,
  type ConduitBuildInfo,
} from "./build-info"
import { getConduitNip89AppDefinition } from "./engine/runtime/nip89-app-identity"
import { normalizeRepositoryUrl } from "./protocol/kernel/format"

type BugReportAppId = "market" | "merchant"

interface BugReportUrlInput {
  app: BugReportAppId
  route?: string | null
  buildInfo?: ConduitBuildInfo
}

/** The app's name in a bug report: its NIP-89 name. */
function getBugReportAppLabel(app: BugReportAppId): string {
  return getConduitNip89AppDefinition(app).name
}

/**
 * A new-issue link on the app's source repository, or "" when the build names
 * no repository (then there is nowhere to report to).
 */
export function buildBugReportUrl({
  app,
  route,
  buildInfo = conduitBuildInfo,
}: BugReportUrlInput): string {
  const sourceUrl = normalizeRepositoryUrl(buildInfo.sourceUrl)
  if (!sourceUrl) return ""
  const url = new URL(`${sourceUrl}/issues/new`)
  const commitUrl = getCommitUrl(buildInfo)
  const appLabel = getBugReportAppLabel(app)

  url.searchParams.set("template", "bug_report.yml")
  url.searchParams.set("title", `[Bug]: ${appLabel}`)
  url.searchParams.set("app", appLabel)
  url.searchParams.set("route", route || "Not provided")
  url.searchParams.set("version", buildInfo.appVersion)
  url.searchParams.set(
    "build",
    [
      buildInfo.shortCommitSha ? `commit ${buildInfo.shortCommitSha}` : null,
      buildInfo.branch ? `branch ${buildInfo.branch}` : null,
      buildInfo.releaseChannel ? `channel ${buildInfo.releaseChannel}` : null,
      commitUrl,
    ]
      .filter(Boolean)
      .join(" / ") || "Unknown"
  )

  return url.toString()
}
