// Usage (from the repo root): bun <this file> <label>
// Starts a local relay and both apps in mock mode against it, loads every
// static route of each app in headless Chromium, and records page errors,
// console errors, failed requests and the IndexedDB databases that exist
// afterwards. Nothing is published; no public relay is configured.
import { createRequire } from "node:module"
import { spawn, type ChildProcess } from "node:child_process"
import { mkdirSync, writeFileSync, rmSync } from "node:fs"
import { join, dirname } from "node:path"

const ROOT = process.cwd()
const req = createRequire(ROOT + "/package.json")
const { chromium } = req("@playwright/test") as typeof import("@playwright/test")
const label = process.argv[2] ?? "run"
const OUT = join(dirname(import.meta.path), "..", "load-apps", label)
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

const RELAY = "ws://127.0.0.1:7777"
const APPS = [
  { name: "merchant", port: 5301, routes: ["/", "/products", "/orders", "/shipping", "/payments", "/wallet", "/messages", "/network", "/profile", "/about", "/privacy-policy", "/terms-of-service"] },
  { name: "market", port: 5302, routes: ["/", "/sellers", "/merchants", "/cart", "/checkout", "/orders", "/messages", "/wallet", "/zapouts", "/network", "/preferences", "/profile", "/about", "/privacy-policy", "/terms-of-service"] },
]
const procs: ChildProcess[] = []
const start = (cmd: string, args: string[], cwd: string, env: Record<string, string>, log: string) => {
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] })
  let buf = ""
  p.stdout!.on("data", (d) => (buf += d)); p.stderr!.on("data", (d) => (buf += d))
  p.on("exit", () => writeFileSync(join(OUT, log), buf))
  procs.push(p)
}
const waitHttp = async (url: string, ms = 60_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { try { const r = await fetch(url); if (r.status < 500) return } catch {} await new Promise((r) => setTimeout(r, 400)) }
  throw new Error(`timeout waiting for ${url}`)
}
try {
  start("bun", ["scripts/dev/relay_bun.ts"], ROOT, { RELAY_DATA_DIR: join(OUT, "relay-data") }, "relay.log")
  for (const app of APPS)
    start("bunx", ["vite", "--mode", "mock", "--port", String(app.port), "--host", "127.0.0.1", "--strictPort"], join(ROOT, "apps", app.name), { VITE_E2E_RELAY_URL: RELAY }, `${app.name}-vite.log`)
  for (const app of APPS) await waitHttp(`http://127.0.0.1:${app.port}/`)
  const browser = await chromium.launch({ headless: true })
  const summary: any[] = []
  const { nip19 } = req("nostr-tools") as typeof import("nostr-tools")
  const { randomBytes } = await import("node:crypto")
  for (const base of APPS) for (const signedIn of [false, true]) {
    const app = { ...base, name: base.name, mode: signedIn ? "signed-in" : "signed-out" }
    const context = await browser.newContext({ serviceWorkers: "block" })
    const external = new Set<string>()
    await context.route("**/*", (route) => {
      const u = new URL(route.request().url())
      if (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.protocol === "data:" || u.protocol === "blob:") return route.continue()
      external.add(u.origin)
      return route.abort()
    })
    if (signedIn) {
      // Throwaway key, generated here and never written anywhere.
      const nsec = nip19.nsecEncode(randomBytes(32))
      const page = await context.newPage()
      const errs: string[] = []
      page.on("pageerror", (e) => errs.push(String(e).slice(0, 300)))
      await page.goto(`http://127.0.0.1:${app.port}${app.name === "merchant" ? "/products" : "/orders"}`, { waitUntil: "domcontentloaded", timeout: 60_000 })
      await page.waitForTimeout(2500)
      let field = page.getByPlaceholder(/secret key/i).first()
      if (!(await field.count())) {
        // The buyer app shows sign-in behind a button.
        const open = page.getByRole("button", { name: /sign in|log in|connect/i }).first()
        if (await open.count()) { await open.click().catch(() => {}); await page.waitForTimeout(1500) }
        field = page.getByPlaceholder(/secret key/i).first()
      }
      let ok = false
      if (await field.count()) {
        await field.fill(nsec)
        await page.getByRole("button", { name: /^sign in$/i }).first().click()
        await page.waitForTimeout(6000)
        ok = !(await page.getByPlaceholder(/secret key/i).count())
      }
      await page.screenshot({ path: join(OUT, `${app.name}-after-sign-in.png`) })
      console.log(`sign-in ${app.name}: ${ok ? "signed in with a throwaway key" : "COULD NOT SIGN IN"}${errs.length ? " pageErrors=" + errs.join(" | ") : ""}`)
      summary.push({ app: app.name, mode: app.mode, signIn: ok, signInErrors: errs })
      await page.close()
    }
    for (const path of app.routes) {
      const page = await context.newPage()
      const pageErrors: string[] = [], consoleErrors: string[] = [], sockets: string[] = []
      page.on("pageerror", (e) => pageErrors.push(String(e?.stack ?? e).slice(0, 600)))
      page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 400)) })
      page.on("websocket", (ws) => sockets.push(ws.url()))
      let status = 0
      try { const r = await page.goto(`http://127.0.0.1:${app.port}${path}`, { waitUntil: "domcontentloaded", timeout: 60_000 }); status = r?.status() ?? 0 } catch (e) { pageErrors.push("goto: " + String(e)) }
      await page.waitForTimeout(3500)
      const text = (await page.evaluate(() => document.body?.innerText ?? "")).replace(/\s+/g, " ").trim()
      const dbs = await page.evaluate(async () => {
        const list = await indexedDB.databases()
        const out: Record<string, { version: number; stores: string[] }> = {}
        for (const d of list) {
          if (!d.name) continue
          out[d.name] = await new Promise((resolve) => {
            const r = indexedDB.open(d.name!)
            r.onsuccess = () => { const s = { version: r.result.version, stores: [...r.result.objectStoreNames].sort() }; r.result.close(); resolve(s) }
            r.onerror = () => resolve({ version: -1, stores: [] })
          })
        }
        return out
      })
      const errorBoundary = /something went wrong|unexpected error|application error/i.test(text)
      await page.screenshot({ path: join(OUT, `${app.name}-${app.mode}${path === "/" ? "-home" : path.replaceAll("/", "-")}.png`) })
      summary.push({ app: app.name, mode: app.mode, path, status, textLength: text.length, textStart: text.slice(0, 140), errorBoundary, pageErrors, consoleErrors, sockets: [...new Set(sockets)], dbs })
      await page.close()
    }
    summary.push({ app: app.name, mode: app.mode, blockedExternalOrigins: [...external].sort() })
    await context.close()
  }
  await browser.close()
  writeFileSync(join(OUT, "summary.json"), JSON.stringify(summary, null, 1))
  let bad = 0
  for (const s of summary) {
    if (s.signIn !== undefined) { if (!s.signIn) bad++; continue }
    if (!s.path) { console.log(`${s.app} ${s.mode}: external origins requested and blocked: ${s.blockedExternalOrigins.join(", ") || "none"}`); continue }
    const nonLocalSockets = s.sockets.filter((u: string) => !u.includes("127.0.0.1"))
    const flag = s.status !== 200 || s.pageErrors.length || s.errorBoundary || s.textLength < 40 || nonLocalSockets.length
    if (flag) bad++
    console.log(`${flag ? "CHECK" : "ok   "} ${s.app} ${s.mode} ${s.path} status=${s.status} text=${s.textLength} pageErrors=${s.pageErrors.length} consoleErrors=${s.consoleErrors.length} sockets=${s.sockets.join(",")}`)
    for (const e of s.pageErrors) console.log("      pageerror: " + e.split("\n")[0])
    for (const e of [...new Set(s.consoleErrors as string[])].slice(0, 6)) console.log("      console: " + e.slice(0, 200))
  }
  const last = summary.filter((s) => s.path).at(-1)
  console.log("IndexedDB after market run:", JSON.stringify(last?.dbs))
  const m = summary.filter((s) => s.app === "merchant" && s.path).at(-1)
  console.log("IndexedDB after merchant run:", JSON.stringify(m?.dbs))
  console.log(bad ? `${bad} routes need a look` : "all routes loaded")
} finally {
  for (const p of procs) p.kill("SIGTERM")
  setTimeout(() => process.exit(0), 800)
}
