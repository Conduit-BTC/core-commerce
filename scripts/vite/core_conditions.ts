import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { defaultClientConditions } from "vite"

const builtCoreEntry = fileURLToPath(
  new URL("../../packages/core/dist/index.js", import.meta.url)
)

/**
 * The resolve conditions of an app in this repository. A build consumes
 * @conduit-markets/core as the built package (packages/core/dist, through the
 * "conduit-built" condition in its exports map), the way an exported template
 * does: it ships that dist and nothing else. Without dist the resolver would
 * take the map's next entry, core's source, without saying so; the build
 * stops instead. The dev server reads the source.
 */
export function coreResolveConditions(command: "build" | "serve"): string[] {
  if (command !== "build") return [...defaultClientConditions]
  if (!existsSync(builtCoreEntry))
    throw new Error(
      "core is not built (missing packages/core/dist/index.js), so this build would use core's source. Run: bun run --filter @conduit-markets/core build"
    )
  return ["conduit-built", ...defaultClientConditions]
}
