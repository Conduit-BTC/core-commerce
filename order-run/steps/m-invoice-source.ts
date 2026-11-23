export default async (page: any, h: any) => {
  await h.goto("/orders", 9000)
  const src = page.getByRole("combobox").filter({ hasText: /Lightning address/i }).first()
  await src.click(); await h.wait(800)
  const opts = await page.getByRole("option").allInnerTexts()
  h.log("options:", JSON.stringify(opts))
  const pick = process.env.PICK
  if (pick) { await page.getByRole("option", { name: new RegExp(pick, "i") }).first().click(); await h.wait(1500)
    const t = await h.text(); const i = t.indexOf("Next step"); h.log("after pick:", t.slice(i, i + 700).replace(/\n/g, " | "))
    const gen = page.getByRole("button", { name: /Generate & send invoice|Send invoice/ }).first()
    h.log("generate disabled:", (await gen.count()) ? await gen.isDisabled() : "none")
    if (process.env.SEND === "1" && (await gen.count()) && !(await gen.isDisabled())) { await gen.click(); await h.wait(15000) }
  }
}
