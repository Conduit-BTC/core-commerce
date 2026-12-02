import { writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
// Refreshes the generated contributor snapshot for one repository:
//   bun scripts/vite/refresh_repository_contributors.ts <owner/name>
// (`bun run contributors:refresh` names Conduit's, the repository Conduit's
// apps list on their About page).
import {
  fetchRepositoryContributorSnapshot,
  type GitHubRepositoryName,
} from "./repository_contributors"

const repository = process.argv[2]?.trim()
if (!repository || !/^[\w.-]+\/[\w.-]+$/.test(repository)) {
  console.error(
    "usage: bun scripts/vite/refresh_repository_contributors.ts <owner/name>"
  )
  process.exit(1)
}

async function readGitHubToken(): Promise<string> {
  const configuredToken =
    process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim()
  if (configuredToken) return configuredToken

  const tokenProcess = Bun.spawn(["gh", "auth", "token"], {
    stdout: "pipe",
    stderr: "ignore",
  })
  const token = (await new Response(tokenProcess.stdout).text()).trim()
  if ((await tokenProcess.exited) !== 0 || !token) {
    throw new Error(
      "Contributor refresh requires GITHUB_TOKEN, GH_TOKEN, or an authenticated gh CLI."
    )
  }
  return token
}

const token = await readGitHubToken()
const snapshot = await fetchRepositoryContributorSnapshot({
  token,
  repository: repository as GitHubRepositoryName,
})
const targetPath = fileURLToPath(
  new URL("./repository_contributors.generated.json", import.meta.url)
)

await writeFile(targetPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8")
console.log(
  `Refreshed ${snapshot.contributors.length} human contributors through ${snapshot.sourceRevision?.slice(0, 12)}.`
)
