export default async (page: any, h: any) => {
  await h.goto("/products/naddr1qvzqqqrkcgpzq2xuyut3sve2uvs6m2sy0d09efd0xht93pslcgf5rt8dzruf32fsqq2kx6r9vd4hqmmfde6z6mt4vukhz7fsxgukxygn236", 7000)
  await page.locator("button", { hasText: /^\+$/ }).first().click(); await h.wait(500)
  await page.getByRole("button", { name: /Add \d+ to cart/ }).first().click(); await h.wait(2500)
  await h.goto("/checkout", 8000)
  const t = await h.text(); h.log("checkout:", t.split("\n").filter((l: string) => /Checkpoint|sats|Total|Shipping/i.test(l)).slice(0, 10).join(" ;; ").slice(0, 500))
}
