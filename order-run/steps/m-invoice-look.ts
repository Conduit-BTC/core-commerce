export default async (page: any, h: any) => {
  await h.goto("/orders", 9000)
  const src = page.getByRole("combobox").filter({ hasText: /Lightning address|invoice|wallet/i }).first()
  h.log("source combobox:", await src.count())
  const selects = await page.locator("select").evaluateAll((els: any[]) => els.map((s) => [...s.options].map((o: any) => `${o.value}=${o.text}`).join(",")))
  h.log("selects:", JSON.stringify(selects).slice(0, 700))
  const t = await h.text(); const i = t.indexOf("Next step")
  h.log("actions:", t.slice(i, i + 900).replace(/\n/g, " | "))
}
