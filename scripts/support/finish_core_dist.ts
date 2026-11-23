// Runs after `tsc` has written packages/core/dist.
//
// The signature check starts a Web Worker with
// `new URL("./verify-worker.ts", import.meta.url)`. A bundler resolves that
// path beside the file that contains it, and in the built package the worker
// is `verify-worker.js`. The compiler rewrites import specifiers but not URL
// strings, so the one reference is rewritten here. The build fails if the
// reference is not found exactly once, or if the worker file is missing.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const dist = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../packages/core/dist"
)
const hostPath = join(dist, "platform-web/relay/public-event-verification.js")
const workerPath = join(dist, "platform-web/relay/verify-worker.js")
const sourceReference = 'new URL("./verify-worker.ts", import.meta.url)'
const builtReference = 'new URL("./verify-worker.js", import.meta.url)'

if (!existsSync(workerPath)) throw new Error(`Missing ${workerPath}`)
const host = readFileSync(hostPath, "utf8")
const found = host.split(sourceReference).length - 1
if (found !== 1)
  throw new Error(
    `Expected one worker reference in ${hostPath}, found ${found}`
  )
writeFileSync(hostPath, host.replace(sourceReference, builtReference))

for (const entry of ["index.js", "index.d.ts", "config.js", "config.d.ts"])
  if (!existsSync(join(dist, entry))) throw new Error(`Missing dist/${entry}`)
console.log("Core dist finished: worker reference points at verify-worker.js.")
