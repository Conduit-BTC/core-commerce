import { expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"

// protocol/kernel/verified-event-table.ts can record an event as verified
// without checking it. Only the admission owner may reach it; everything else
// goes through protocol/kernel/verified-event.ts, which exports the safe
// names. This test fails when any other file imports the table.
const root = resolve(import.meta.dir, "..")
const allowed = new Set([
  "packages/core/src/protocol/kernel/verified-event.ts",
  "packages/core/src/platform-web/relay/public-event-verification.ts",
])

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", "dist", ".git", ".vite"].includes(entry.name)) continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) sourceFiles(path, out)
    else if (/\.[cm]?[jt]sx?$/.test(entry.name)) out.push(path)
  }
  return out
}

test("only the admission owner imports the verified-event table", () => {
  const importers = ["templates", "conduit", "packages", "scripts", "tests"]
    .flatMap((dir) => sourceFiles(join(root, dir)))
    .filter((path) =>
      /from\s+["'][^"']*verified-event-table["']|import\(\s*["'][^"']*verified-event-table["']/.test(
        readFileSync(path, "utf8")
      )
    )
    .map((path) => relative(root, path).replaceAll("\\", "/"))
    .sort()
  expect(importers).toEqual([...allowed].sort())
})

test("the package does not expose the table as a subpath", () => {
  const manifest = JSON.parse(
    readFileSync(join(root, "packages/core/package.json"), "utf8")
  ) as { exports: Record<string, string | null> }
  expect(manifest.exports["./protocol/kernel/verified-event-table"]).toBeNull()
})

test("the kernel index exports no way to record an event as verified", async () => {
  const kernel = await import("../packages/core/src/protocol/kernel")
  for (const name of [
    "mintVerifiedPublicEvent",
    "rememberVerifiedPublicEvent",
    "resetVerifiedPublicEventTable",
    "verifySchnorrSync",
    "hasVerifiedPublicEvent",
  ]) {
    expect(name in kernel).toBe(false)
  }
  expect(typeof kernel.isVerifiedNostrEvent).toBe("function")
})
