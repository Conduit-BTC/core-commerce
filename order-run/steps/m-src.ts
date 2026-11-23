export default async (page: any, h: any) => {
  await h.goto("/orders", 10000)
  const combos = await page.getByRole("combobox").evaluateAll((els: any[]) => els.map((e) => `${e.tagName}|${e.getAttribute("aria-label")}|${(e.innerText || "").trim().slice(0, 40)}|${e.disabled}`))
  h.log("comboboxes:", combos.join(" ;; "))
  const selects = await page.locator("select").evaluateAll((els: any[]) => els.map((s) => `${s.getAttribute("aria-label")}|${s.value}|${[...s.options].map((o: any) => o.text).join(",")}`))
  h.log("selects:", selects.join(" ;; ").slice(0, 600))
  const src = page.getByRole("combobox").filter({ hasText: /Lightning address|wallet|BOLT11/i }).first()
  h.log("src count:", await src.count())
  await src.click(); await h.wait(1000)
  h.log("options:", JSON.stringify(await page.getByRole("option").allInnerTexts()))
  const opt = page.getByRole("option", { name: /Paste BOLT11/i }).first()
  h.log("opt:", await opt.count())
  if (await opt.count()) { await opt.click(); await h.wait(1500) }
  const t = await h.text(); const i = t.indexOf("Next step"); h.log("after:", t.slice(i, i + 400).replace(/\n/g, " | "))
  h.log("textareas:", await page.locator("textarea:visible").count())
}
