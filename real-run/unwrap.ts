// Decrypts the test relay's gift wraps with the two throwaway keys and prints each rumor briefly.
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
const req = createRequire(process.cwd() + "/package.json")
const { nip19, nip59, getPublicKey } = req("nostr-tools")
const [eventsFile, keysFile] = process.argv.slice(2)
const keys = Object.fromEntries(readFileSync(keysFile, "utf8").trim().split("\n").map((l) => { const [r, nsec] = l.split(" "); const sk = nip19.decode(nsec).data; return [getPublicKey(sk), { r, sk }] }))
const seen = new Set<string>()
for (const line of readFileSync(eventsFile, "utf8").split("\n")) {
  if (!line.trim()) continue
  let e = JSON.parse(line); e = e.event ?? e
  if (e.kind !== 1059) continue
  const p = e.tags.find((t: string[]) => t[0] === "p")?.[1]
  const k = keys[p]; if (!k) { console.log("wrap to unknown", p?.slice(0, 8)); continue }
  try {
    const r = nip59.unwrapEvent(e, k.sk)
    const from = keys[r.pubkey]?.r ?? r.pubkey.slice(0, 8)
    const tags = r.tags.filter((t: string[]) => !["p"].includes(t[0])).map((t: string[]) => t.slice(0, 3).map((x) => String(x).slice(0, 40)).join("="))
    const dup = seen.has(r.id) ? " (copy)" : ""; seen.add(r.id)
    console.log(`${new Date(r.created_at * 1000).toISOString().slice(11, 19)} to ${k.r} from ${from} kind ${r.kind}${dup} | ${tags.join(" ")} | ${String(r.content).replace(/\s+/g, " ").slice(0, Number(process.env.CLEN ?? 160))}`)
  } catch (err) { console.log("unwrap failed for", k.r, String(err).slice(0, 80)) }
}
