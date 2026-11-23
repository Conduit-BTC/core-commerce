// Signs in with a throwaway key generated here; it lives only in the browser profile.
import { createRequire } from "node:module"
import { randomBytes } from "node:crypto"
export default async (page: any, h: any) => {
  const req = createRequire(process.cwd() + "/package.json")
  const { nip19 } = req("nostr-tools")
  await h.goto(process.env.START ?? "/")
  let field = page.getByPlaceholder(/secret key/i).first()
  if (!(await field.count())) {
    const open = page.getByRole("button", { name: /sign in|log in|connect/i }).first()
    if (await open.count()) { await open.click(); await h.wait(1200) }
    field = page.getByPlaceholder(/secret key/i).first()
  }
  if (!(await field.count())) { h.log("no sign-in field; already signed in?"); return }
  await field.fill(nip19.nsecEncode(randomBytes(32)))
  await page.getByRole("button", { name: /^sign in$/i }).first().click()
  await h.wait(6000)
}
