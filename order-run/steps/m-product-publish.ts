export default async (page: any, h: any) => {
  await h.goto("/products", 3500)
  await page.getByRole("button", { name: /Add product/ }).first().click()
  await h.wait(2500)
  const dlg = page.getByRole("dialog").first()
  let url = page.locator('input[type="url"]:visible').last()
  if (!(await url.count())) { await dlg.getByRole("button", { name: /Add by URL/ }).click(); await h.wait(800); url = page.locator('input[type="url"]:visible').last() }
  await url.fill("https://image.nostr.build/checkpoint-mug-local-test.png"); await h.wait(300)
  const add = page.getByRole("button", { name: /^(Add|Add image|Use URL|Save)$/ }).last()
  if (await add.count()) await add.click(); else await url.press("Enter")
  await h.wait(1500)
  h.log("zaps:", await dlg.getByRole("checkbox").nth(0).isChecked(), "title:", await dlg.getByLabel("Title").inputValue(), "price:", await dlg.getByLabel("Price").inputValue(), "stock:", await dlg.getByLabel("Stock quantity").inputValue())
  const text = await h.text()
  h.log("validation lines:", text.split("\n").filter((l: string) => /required|must|Add a |not set up|Minimum/i.test(l)).join(" ;; ").slice(0, 500))
  if (process.env.PUBLISH === "1") { await dlg.getByRole("button", { name: /Publish product/ }).click(); await h.wait(Number(process.env.WAIT ?? 12000)) }
}
