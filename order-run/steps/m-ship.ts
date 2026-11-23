export default async (page: any, h: any) => {
  await h.goto("/orders", 9000)
  await page.getByLabel("Tracking code").fill("LOCALTEST123"); await page.getByLabel("Carrier").fill("Test Carrier")
  await page.getByLabel(/Additional notes/).fill("Shipped in the checkpoint run."); await h.wait(400)
  await page.getByRole("button", { name: /Send shipping update/ }).click(); await h.wait(14000)
  let t = await h.text(); let i = t.indexOf("Order progress"); h.log("after ship:", t.slice(i, i + 900).replace(/\n/g, " | "))
}
