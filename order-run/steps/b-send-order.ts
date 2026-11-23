export default async (page: any, h: any) => {
  await h.goto("/checkout", 8000)
  const f = async (label: RegExp, v: string) => { await page.getByLabel(label).first().fill(v); await h.wait(150) }
  await f(/^First name/, "Test"); await f(/^Last name/, "Buyer")
  await f(/^Street address/, "500 Local Relay St"); await f(/^Postal\/ZIP/, "78701")
  await f(/^City/, "Austin"); await f(/^State/, "TX")
  await f(/^Email/, "buyer@example.com")
  await page.getByLabel(/Order note/).fill("Checkpoint order on a local relay.")
  await h.wait(1500)
  const t1 = await h.text()
  h.log("status lines:", t1.split("\n").filter((l: string) => /required|still needs|covers|Shipping|valid|Complete/i.test(l)).slice(0, 8).join(" ;; ").slice(0, 600))
  const send = page.getByRole("button", { name: /^Send order$/ })
  h.log("send disabled:", await send.isDisabled())
  if (process.env.SEND === "1") { await send.click(); await h.wait(Number(process.env.WAIT ?? 20000)) }
}
