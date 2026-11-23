export default async (page: any, h: any) => {
  await h.goto("/products", 3500)
  await page.getByRole("button", { name: /Add product/ }).first().click()
  await h.wait(2000)
  const dlg = page.getByRole("dialog")
  await dlg.getByLabel("Title").fill("Checkpoint Mug")
  await dlg.getByLabel("Summary").fill("Local relay checkpoint order. Not a real listing.")
  await dlg.getByLabel("Price").fill("2100")
  await dlg.getByLabel("Stock quantity").fill("5")
  await dlg.getByLabel("Shipping weight").fill("300")
  const tags = dlg.getByLabel("Tags")
  for (const t of ["checkpoint", "mug", "localtest"]) { await tags.fill(t); await tags.press("Enter"); await h.wait(200) }
  // public zaps checkbox state
  const boxes = dlg.getByRole("checkbox")
  const n = await boxes.count()
  for (let i = 0; i < n; i++) h.log("checkbox", i, await boxes.nth(i).isChecked(), (await boxes.nth(i).evaluate((el: any) => el.closest("label,div")?.innerText ?? "")).slice(0, 60).replace(/\n/g, " "))
  if (process.env.IMAGE) {
    await dlg.getByRole("button", { name: /Add by URL/ }).click(); await h.wait(800)
    const url = page.getByPlaceholder(/https?:/i).last()
    h.log("url inputs", await url.count())
    if (await url.count()) { await url.fill(process.env.IMAGE); await url.press("Enter"); await h.wait(1500) }
  }
  if (process.env.PUBLISH === "1") { await dlg.getByRole("button", { name: /Publish product/ }).click(); await h.wait(Number(process.env.WAIT ?? 9000)) }
}
