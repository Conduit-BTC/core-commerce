export default async (page: any, h: any) => {
  await h.goto(process.env.GO ?? "/orders", Number(process.env.LOAD ?? 10000))
  const t = await h.text(); const i = Math.max(0, t.indexOf(process.env.FROM ?? "Order progress"))
  h.log("page:", t.slice(i, i + Number(process.env.LEN ?? 1100)).replace(/\n/g, " | "))
  const b = await page.locator("button:visible").evaluateAll((els: any[]) => els.map((e) => `${e.disabled ? "(x)" : ""}${(e.innerText || e.getAttribute("aria-label") || "").trim().slice(0, 40)}`).filter(Boolean))
  h.log("buttons:", b.join(" ; ").slice(0, 900))
}
