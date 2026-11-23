export default async (page: any, h: any) => {
  await h.goto("/orders", 10000)
  await page.getByRole("button", { name: /^Message merchant$/ }).first().click(); await h.wait(5000)
  const box = page.locator("textarea:visible, input[placeholder*='essage' i]:visible").last()
  h.log("url:", page.url().replace(/^https?:\/\/[^/]+/, "").slice(0, 80), "box:", await box.count())
  if (await box.count()) { await box.fill("Buyer here: thanks, checkpoint message."); await h.wait(300)
    const send = page.getByRole("button", { name: /^Send( message)?$/ }).last(); h.log("send:", await send.count())
    if (await send.count()) await send.click(); else await box.press("Enter")
    await h.wait(10000) }
}
