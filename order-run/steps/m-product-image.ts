export default async (page: any, h: any) => {
  await h.goto("/products", 3500)
  await page.getByRole("button", { name: /Add product/ }).first().click()
  await h.wait(2500)
  const dlg = page.getByRole("dialog")
  h.log("title now:", await dlg.getByLabel("Title").inputValue())
  const zaps = dlg.getByRole("checkbox").nth(0)
  if (await zaps.isChecked()) { await zaps.click(); await h.wait(300) }
  h.log("public zaps:", await zaps.isChecked())
  await dlg.getByRole("button", { name: /Add by URL/ }).click(); await h.wait(1000)
  const inputs = await page.locator("input:visible").evaluateAll((els: any[]) => els.map((e) => `${e.type}|${e.placeholder}|${e.getAttribute("aria-label")}|${e.value.slice(0, 30)}`))
  h.log("inputs after Add by URL:", inputs.filter((x: string) => /url|http|image/i.test(x)).join(" ;; "))
  const url = page.locator('input[type="url"]:visible, input[placeholder*="http" i]:visible, input[aria-label*="image" i]:visible').last()
  if (await url.count()) {
    await url.fill("https://example.com/checkpoint-mug.png"); await h.wait(300)
    const add = page.getByRole("button", { name: /^(Add|Add image|Use URL|Save)$/ }).last()
    h.log("add buttons:", await add.count())
    if (await add.count()) await add.click(); else await url.press("Enter")
    await h.wait(1500)
  }
  if (process.env.PUBLISH === "1") { await page.getByRole("dialog").first().getByRole("button", { name: /Publish product/ }).click(); await h.wait(Number(process.env.WAIT ?? 10000)) }
}
