/**
 * Known issues batch 3: the shop's dev server listened on every network
 * interface by default (`server.host: true`), so anyone on the same network
 * could open a development shop. Every dev server config now leaves Vite's
 * default (this machine only); `--host` opens one to the network on request.
 *
 * Reads each app's Vite config: the templates, their standalone projects and
 * Conduit's overlay.
 */
import { describe, expect, it } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const repo = join(import.meta.dir, "..")
const configs = [
  ...new Bun.Glob("{templates,conduit}/*/vite*.config.ts").scanSync(repo),
  ...new Bun.Glob("templates/*/standalone/vite.config.ts").scanSync(repo),
].sort()

describe("the dev servers", () => {
  it("covers every app's config", () => {
    for (const app of ["templates/shop", "templates/sell"]) {
      expect(configs).toContain(`${app}/vite.config.ts`)
      expect(configs).toContain(`${app}/standalone/vite.config.ts`)
    }
    expect(configs).toContain("conduit/shop/vite.config.ts")
    expect(configs).toContain("conduit/sell/vite.config.ts")
  })

  it("listen on this machine only unless --host is given", () => {
    const hosts = configs.flatMap((path) =>
      [
        ...readFileSync(join(repo, path), "utf8").matchAll(
          /\bhost\s*:\s*([^,}\n]+)/g
        ),
      ].map((match) => `${path}: ${match[1]!.trim()}`)
    )
    expect(
      hosts.filter((entry) => !/: "(127\.0\.0\.1|localhost)"$/.test(entry))
    ).toEqual([])
  })
})
