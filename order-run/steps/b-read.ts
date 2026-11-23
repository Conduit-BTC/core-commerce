export default async (page: any, h: any) => {
  await h.goto("/orders", 12000)
  await page.getByRole("button", { name: /^Message merchant$/ }).first().click(); await h.wait(5000)
  const t = await h.text(); h.log("buyer sees merchant reply:", /Merchant here: received, thank you\./.test(t), "| own message:", /Buyer here: thanks/.test(t))
}
