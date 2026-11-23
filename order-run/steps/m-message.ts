export default async (page: any, h: any) => {
  await h.goto("/orders", 10000)
  await page.getByRole("button", { name: /^Message \(\d+\)$/ }).first().click(); await h.wait(5000)
  const t0 = await h.text(); h.log("merchant sees buyer message:", /Buyer here: thanks, checkpoint message\./.test(t0))
  const box = page.getByPlaceholder(/message/i).last()
  h.log("box:", await box.count())
  await box.fill("Merchant here: received, thank you."); await h.wait(300)
  const send = page.getByRole("button", { name: /^Send( message)?$/ }).last()
  if (await send.count()) await send.click(); else await box.press("Enter")
  await h.wait(10000)
  const t1 = await h.text(); h.log("merchant message shown:", /Merchant here: received, thank you\./.test(t1))
}
