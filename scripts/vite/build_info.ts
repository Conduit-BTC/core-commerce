import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import type { Plugin } from "vite"
import {
  createPublicDeploymentManifest,
  resolveDeploymentProfile,
} from "./deployment_profile.ts"

type PackageJson = {
  name?: string
  version?: string
}

function readPackageJson(appDir: string): PackageJson {
  return JSON.parse(
    readFileSync(resolve(appDir, "package.json"), "utf8")
  ) as PackageJson
}

function readPackageVersion(appDir: string): string {
  const packageJson = readPackageJson(appDir)
  return packageJson.version?.trim() || "0.0.0"
}

function readAppId(appDir: string): string {
  return (
    readPackageJson(appDir).name?.replace(/^@conduit-markets\//, "") ||
    "unknown"
  )
}

function readGitValue(args: string[]): string {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
  } catch {
    return ""
  }
}

function getCommitSha(): string {
  return (
    process.env.VITE_BUILD_COMMIT?.trim() ||
    process.env.CF_PAGES_COMMIT_SHA?.trim() ||
    process.env.GITHUB_SHA?.trim() ||
    readGitValue(["rev-parse", "HEAD"])
  )
}

function getBranchName(): string {
  return (
    process.env.VITE_BUILD_BRANCH?.trim() ||
    process.env.CF_PAGES_BRANCH?.trim() ||
    process.env.GITHUB_HEAD_REF?.trim() ||
    process.env.GITHUB_REF_NAME?.trim() ||
    readGitValue(["rev-parse", "--abbrev-ref", "HEAD"])
  )
}

/**
 * The app's source repository: VITE_SOURCE_URL, else the repository a GitHub
 * Actions build runs in, else the app's own default (its vite.config.ts), else
 * none ("": the About page shows no source link and bug reports need
 * app.bugReportUrl).
 */
function getSourceUrl(fallback: string): string {
  const githubRepo = process.env.GITHUB_REPOSITORY?.trim()
  const githubServer = process.env.GITHUB_SERVER_URL?.trim()

  return (
    process.env.VITE_SOURCE_URL?.trim() ||
    (githubRepo
      ? `${githubServer || "https://github.com"}/${githubRepo}`
      : fallback)
  )
}

export function createConduitBuildContract(
  appDir: string,
  options: {
    /** The source repository when the environment names none. Default: none. */
    sourceUrl?: string
  } = {}
): {
  define: Record<string, string>
  deploymentManifestPlugin: Plugin
} {
  const branchName = getBranchName()
  const buildTime =
    process.env.VITE_BUILD_TIME?.trim() || new Date().toISOString()
  const commitSha = getCommitSha()
  const sourceUrl = getSourceUrl(options.sourceUrl?.trim() ?? "")
  const profile = resolveDeploymentProfile()
  const app = readAppId(appDir)
  const deploymentManifest = createPublicDeploymentManifest({
    app,
    profile,
    commitSha,
    branch: branchName,
    buildTime,
    sourceUrl,
  })

  const define: Record<string, string> = {
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(
      readPackageVersion(appDir)
    ),
    "import.meta.env.VITE_BUILD_COMMIT": JSON.stringify(commitSha),
    "import.meta.env.VITE_BUILD_BRANCH": JSON.stringify(branchName),
    "import.meta.env.VITE_BUILD_TIME": JSON.stringify(buildTime),
    "import.meta.env.VITE_SOURCE_URL": JSON.stringify(sourceUrl),
    "import.meta.env.VITE_RELEASE_CHANNEL": JSON.stringify(
      profile.releaseChannel
    ),
    "import.meta.env.VITE_DEPLOYMENT_PROFILE": JSON.stringify(profile.name),
    "import.meta.env.VITE_PUBLIC_CONFIG_DIGEST": JSON.stringify(
      profile.configDigest
    ),
    "import.meta.env.VITE_DM_BOOTSTRAP_WRITES": JSON.stringify(
      profile.publicFeatures.dmCompatibilityOrderRoutingEnabled
        ? "true"
        : "false"
    ),
  }

  // A local run without an explicit VITE_LIGHTNING_NETWORK in the process
  // environment must leave the value to Vite's dotenv files, so that
  // `vite --mode mock` picks up `.env.mock`. Defining it here would pin the
  // browser to the profile default ("mainnet") and silently disable mock mode.
  if (profile.name !== "local" || process.env.VITE_LIGHTNING_NETWORK?.trim()) {
    define["import.meta.env.VITE_LIGHTNING_NETWORK"] = JSON.stringify(
      profile.lightningNetwork
    )
  }

  // Local Vite dotenv settings are loaded after this contract is created.
  // Only managed profiles override them with code-owned values.
  if (profile.name !== "local") {
    // Managed sign-in availability is code-owned and visible in the manifest.
    define["import.meta.env.VITE_ENABLE_LOCAL_KEY_SIGNER"] = JSON.stringify(
      profile.publicFeatures.localKeySignerEnabled ? "true" : "false"
    )
    define["import.meta.env.VITE_CHECKOUT_PRICING_POLICY"] = JSON.stringify(
      profile.checkoutPricingPolicy
    )
  }

  const deploymentManifestPlugin: Plugin = {
    name: "conduit-deployment-manifest",
    apply: "build",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: ".well-known/conduit-deployment.json",
        source: `${JSON.stringify(deploymentManifest, null, 2)}\n`,
      })
    },
  }

  return { define, deploymentManifestPlugin }
}

export function defineConduitBuildEnv(appDir: string): Record<string, string> {
  return createConduitBuildContract(appDir).define
}
