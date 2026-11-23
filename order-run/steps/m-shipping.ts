export default async (page: any, h: any) => {
  await h.goto("/shipping", 3500)
  // origin country
  await page.getByLabel("Origin country").first().click(); await h.wait(600)
  const search = page.getByPlaceholder(/search/i).last()
  if (await search.count()) { await search.fill("United States"); await h.wait(500) }
  await page.getByRole("option", { name: /United States/ }).first().click(); await h.wait(600)
  // currency: sats (no exchange rate needed)
  await page.locator("select").nth(0).selectOption("SATS").catch(async () => { await page.getByLabel("Shipping currency").first().click(); await page.getByRole("option", { name: /^SATS$/ }).click() })
  await h.wait(400)
  await page.getByLabel("Up to weight").first().fill("5000")
  await page.getByLabel("Shipping price").first().fill("100")
  await h.wait(500)
  if (process.env.PUBLISH === "1") { await page.getByRole("button", { name: /Publish shipping rates/ }).click(); await h.wait(Number(process.env.WAIT ?? 6000)) }
}
