export default async (page: any, h: any) => {
  await h.goto("/orders", 9000)
  await page.getByRole("combobox").filter({ hasText: /Lightning address|wallet|BOLT11/i }).first().click(); await h.wait(600)
  await page.getByRole("option", { name: /Paste BOLT11/i }).first().click(); await h.wait(1500)
  if (process.env.INVOICE) {
    const box = page.getByPlaceholder(/lnbc|bolt11|invoice/i).first()
    h.log("box:", await box.count())
    await box.fill(process.env.INVOICE); await h.wait(600)
    const send = page.getByRole("button", { name: /Validate & send invoice/ }).first()
    h.log("send disabled:", await send.isDisabled())
    if (!(await send.isDisabled())) { await send.click(); await h.wait(15000) }
    const t = await h.text(); const i = t.indexOf("Order progress"); h.log("after:", t.slice(i, i + 1200).replace(/\n/g, " | "))
  }
}
