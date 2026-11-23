export default async (page: any, h: any) => {
  await h.goto("/orders", 9000)
  let t = await h.text(); let i = t.indexOf("Next step"); h.log("before:", t.slice(i, i + 500).replace(/\n/g, " | "))
  if (!/Paste BOLT11 manually/.test(t.slice(i, i + 200))) {
    await page.getByRole("combobox").filter({ hasText: /Lightning address|wallet|BOLT11/i }).first().click(); await h.wait(600)
    await page.getByRole("option", { name: /Paste BOLT11/i }).first().click(); await h.wait(1200)
  }
  const fields = await page.locator("textarea:visible, input[type=text]:visible").evaluateAll((els: any[]) => els.map((e) => `${e.tagName}|${e.id}|${e.placeholder}|${e.getAttribute("aria-label")}|${document.querySelector(`label[for="${e.id}"]`)?.textContent ?? ""}`))
  h.log("fields:", fields.join(" ;; ").slice(0, 600))
  const box = page.locator("textarea:visible").last()
  await box.fill("lnbcrt43u1pmockcheckpoint"); await h.wait(500)
  const send = page.getByRole("button", { name: /Validate & send invoice/ }).first()
  h.log("send disabled:", await send.isDisabled())
  await send.click(); await h.wait(15000)
  t = await h.text(); i = t.indexOf("Order progress"); h.log("after:", t.slice(i, i + 1100).replace(/\n/g, " | "))
}
