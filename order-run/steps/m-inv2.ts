export default async (page: any, h: any) => {
  await h.goto("/orders", 10000)
  await page.getByRole("combobox").filter({ hasText: /Lightning address|wallet|BOLT11/i }).first().click(); await h.wait(1000)
  await page.getByRole("option", { name: /Paste BOLT11/i }).first().click(); await h.wait(1500)
  const fields = await page.locator("textarea, input").evaluateAll((els: any[]) => els.filter((e) => e.getBoundingClientRect().width > 0).map((e) => `${e.tagName}|${e.type}|${e.id}|${e.placeholder}|${document.querySelector(`label[for="${e.id}"]`)?.textContent ?? ""}`))
  h.log("fields:", fields.join(" ;; ").slice(0, 700))
  let box = page.getByLabel(/BOLT11/i).first()
  if (!(await box.count())) box = page.getByPlaceholder(/lnbc|bolt11|invoice/i).first()
  h.log("box:", await box.count())
  // A signed regtest test invoice for the exact amount the screen asks for (mock mode
  // checks a pasted invoice since known-issues-29; a made-up string is refused).
  const page_text = await h.text()
  const sats = Number((page_text.match(/must be exactly ([\d,]+) sats/) ?? [])[1]?.replace(/,/g, "") ?? "4300")
  const { makeSignedBolt11Fixture } = await import(process.cwd() + "/tests/support/signed-bolt11-fixture.ts")
  const invoice = makeSignedBolt11Fixture({ hrp: `lnbcrt${sats * 10}n`, createdAt: Math.floor(Date.now() / 1000) })
  h.log("invoice for", sats, "sats:", invoice.slice(0, 24) + "...")
  await box.fill(invoice); await h.wait(500)
  const send = page.getByRole("button", { name: /Validate & send invoice/ }).first()
  h.log("send disabled:", await send.isDisabled())
  await send.click(); await h.wait(15000)
  const t = await h.text(); const i = t.indexOf("Order progress"); h.log("after:", t.slice(i, i + 1100).replace(/\n/g, " | "))
}
