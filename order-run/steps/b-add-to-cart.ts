export default async (page: any, h: any) => {
  await h.goto("/products/naddr1qvzqqqrkcgpzphtgpw3yxvmvm2wg3uwalnl2xtnl9q8y42ezwysfa7a79duq4f7yqq2kx6r9vd4hqmmfde6z6mt4vukk6df5dd5x64paswn", 6000)
  await page.locator("button", { hasText: /^\+$/ }).first().click(); await h.wait(500) // quantity 2
  await page.getByRole("button", { name: /Add \d+ to cart/ }).first().click(); await h.wait(2500)
  await h.goto("/checkout", 8000)
}
