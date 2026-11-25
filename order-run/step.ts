// Usage (from the repo root): bun <this file> <merchant|market> <step file> [label]
// Runs one step of the manual order run in a persistent browser profile, so
// sign-in and local data survive between steps. The step file default-exports
// async (page, h) => void. Afterwards the page state is printed and a
// screenshot is saved. Only local servers are reachable: every other HTTP
// request is blocked, and non-local websockets are reported.
import { createRequire } from "node:module"
import { mkdirSync, writeFileSync } from "node:fs"
import { join, dirname, resolve } from "node:path"
const ROOT = process.cwd()
const req = createRequire(ROOT + "/package.json")
const { chromium } = req("@playwright/test") as typeof import("@playwright/test")
const [app, stepFile, label = "step"] = process.argv.slice(2)
const PORT = app === "merchant" ? 3001 : 3000
const DIR = dirname(import.meta.path)
const OUT = join(DIR, "out"); mkdirSync(OUT, { recursive: true })
// RECORD=1 saves a video and a Playwright trace of this step under out/video and out/trace.
const RECORD = process.env.RECORD === "1"
const context = await chromium.launchPersistentContext(join(DIR, `profile-${app}`), { headless: true, serviceWorkers: "block", viewport: { width: 1280, height: 900 }, ...(RECORD ? { recordVideo: { dir: join(OUT, "video", label), size: { width: 1280, height: 900 } } } : {}) })
if (RECORD) await context.tracing.start({ screenshots: true, snapshots: true, title: `${app} ${label}` })
const external = new Set<string>(), sockets = new Set<string>(), pageErrors: string[] = [], consoleErrors: string[] = []
await context.route("**/*", (route) => {
  const u = new URL(route.request().url())
  if (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.protocol === "data:" || u.protocol === "blob:") return route.continue()
  external.add(u.origin); return route.abort()
})
const page = context.pages()[0] ?? (await context.newPage())
page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 300)))
page.on("console", (m) => { if (m.type() === "error" && !/ERR_FAILED/.test(m.text())) consoleErrors.push(m.text().slice(0, 300)) })
page.on("websocket", (ws) => sockets.add(ws.url().split("?")[0]))
const h = {
  base: `http://127.0.0.1:${PORT}`,
  goto: async (path: string, wait = 2500) => { await page.goto(`http://127.0.0.1:${PORT}${path}`, { waitUntil: "domcontentloaded" }); await page.waitForTimeout(wait) },
  wait: (ms: number) => page.waitForTimeout(ms),
  click: async (name: string | RegExp, role: "button" | "link" | "tab" | "menuitem" | "option" | "checkbox" | "radio" | "combobox" = "button", nth = 0) => { await page.getByRole(role, { name }).nth(nth).click(); await page.waitForTimeout(600) },
  fill: async (placeholderOrLabel: string | RegExp, value: string, nth = 0) => {
    let loc = page.getByPlaceholder(placeholderOrLabel).nth(nth)
    if (!(await loc.count())) loc = page.getByLabel(placeholderOrLabel).nth(nth)
    await loc.fill(value); await page.waitForTimeout(200)
  },
  text: async () => (await page.evaluate(() => document.body.innerText)).replace(/\n{2,}/g, "\n"),
  log: (...a: unknown[]) => console.log("  [step]", ...a),
}
let failed: unknown
try { const mod = await import(resolve(stepFile)); await mod.default(page, h) } catch (e) { failed = e }
await page.waitForTimeout(800)
const state = await page.evaluate(() => {
  const vis = (el: Element) => { const r = (el as HTMLElement).getBoundingClientRect(); const s = getComputedStyle(el as HTMLElement); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" }
  const t = (el: Element) => ((el as HTMLElement).innerText || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 60)
  return {
    url: location.pathname + location.search + location.hash,
    headings: [...document.querySelectorAll("h1,h2,h3")].filter(vis).map(t).filter(Boolean).slice(0, 25),
    buttons: [...document.querySelectorAll("button,[role=button],a[href]")].filter(vis).map((el) => `${(el as HTMLButtonElement).disabled ? "(disabled) " : ""}${t(el)}`).filter((x) => x.replace("(disabled) ", "")).slice(0, 80),
    inputs: [...document.querySelectorAll("input,textarea,select,[role=combobox]")].filter(vis).map((el) => { const i = el as HTMLInputElement; const id = i.id; const lab = id ? document.querySelector(`label[for="${id}"]`) : null; return `${el.tagName.toLowerCase()}${i.type ? ":" + i.type : ""} label="${lab ? t(lab) : i.getAttribute("aria-label") ?? ""}" placeholder="${i.placeholder ?? ""}" value="${(i.value ?? "").slice(0, 40)}"` }).slice(0, 60),
    dialogs: [...document.querySelectorAll("[role=dialog],[role=alertdialog]")].filter(vis).map((el) => t(el)),
    alerts: [...document.querySelectorAll("[role=alert],[role=status],[data-sonner-toast]")].filter(vis).map(t).filter(Boolean).slice(0, 10),
  }
})
const text = (await page.evaluate(() => document.body.innerText)).replace(/\n{2,}/g, "\n")
await page.screenshot({ path: join(OUT, `${label}.png`), fullPage: false })
writeFileSync(join(OUT, `${label}.txt`), text)
console.log(`== ${app} ${label}  url=${state.url}${failed ? "  STEP FAILED: " + String(failed).slice(0, 400) : ""}`)
console.log("headings:", state.headings.join(" | "))
console.log("buttons:", state.buttons.join(" | "))
console.log("inputs:\n  " + state.inputs.join("\n  "))
if (state.dialogs.length) console.log("dialogs:", state.dialogs.join(" || "))
if (state.alerts.length) console.log("alerts:", state.alerts.join(" || "))
if (pageErrors.length) console.log("PAGE ERRORS:", pageErrors.join(" || "))
if (consoleErrors.length) console.log("console errors:", [...new Set(consoleErrors)].slice(0, 6).join(" || "))
const nonLocal = [...sockets].filter((u) => !u.includes("127.0.0.1"))
if (nonLocal.length) console.log("NON-LOCAL SOCKETS:", nonLocal.join(", "))
if (external.size) console.log("blocked external HTTP origins:", [...external].join(", "))
if (RECORD) { mkdirSync(join(OUT, "trace"), { recursive: true }); await context.tracing.stop({ path: join(OUT, "trace", `${label}-${app}.zip`) }) }
await context.close()
process.exit(failed ? 1 : 0)
