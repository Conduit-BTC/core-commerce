import { expect, test } from "bun:test"
import { resolve } from "node:path"

// A bundler may evaluate a shared chunk of core before the app module that
// calls configure(), whatever order the app's imports are written in. So no
// module of core or ui may read `config` while it is being imported: reads
// belong inside functions. Each barrel is imported here in a fresh process
// with no configuration; a module-scope read throws.
const root = resolve(import.meta.dir, "..")

for (const entry of [
  "packages/core/src/index.ts",
  "packages/core/src/legacy/index.ts",
  "packages/ui/src/index.ts",
]) {
  test(`${entry} can be imported before configure()`, () => {
    const result = Bun.spawnSync({
      cmd: [
        process.execPath,
        "-e",
        `await import(${JSON.stringify(resolve(root, entry))}); ` +
          `const { isConduitConfigured } = await import(${JSON.stringify(resolve(root, "packages/core/src/config.ts"))}); ` +
          "if (isConduitConfigured()) throw new Error(\"expected an unconfigured core\"); console.log(\"imported\")",
      ],
      // Outside the repo root, so no bunfig preload can configure core.
      cwd: resolve(root, "scripts"),
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(result.stderr.toString()).toBe("")
    expect(result.stdout.toString().trim()).toBe("imported")
    expect(result.exitCode).toBe(0)
  })
}
