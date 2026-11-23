// Opens the merchant or buyer orders page and clicks one button by name.
export default async (page: any, h: any) => {
  await h.goto(process.env.GO ?? "/orders", Number(process.env.LOAD ?? 9000))
  const name = new RegExp(process.env.CLICK ?? "^$")
  const b = page.getByRole("button", { name }).first()
  h.log("button found:", await b.count(), "disabled:", (await b.count()) ? await b.isDisabled() : "-")
  await b.click(); await h.wait(Number(process.env.WAIT ?? 12000))
  if (process.env.CLICK2) { const c = page.getByRole("button", { name: new RegExp(process.env.CLICK2) }).last(); h.log("second button:", await c.count()); if (await c.count()) { await c.click(); await h.wait(Number(process.env.WAIT2 ?? 12000)) } }
}
