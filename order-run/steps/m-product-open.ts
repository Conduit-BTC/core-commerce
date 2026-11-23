export default async (page: any, h: any) => {
  await h.goto("/products", 3500)
  await page.getByRole("button", { name: /Add product/ }).first().click()
  await h.wait(2500)
}
