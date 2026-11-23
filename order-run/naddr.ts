import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
const { nip19 } = createRequire(process.cwd() + "/package.json")("nostr-tools")
const rows = readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean).map((l) => { const e = JSON.parse(l); return e.event ?? e })
const p = rows.filter((e: any) => e.kind === 30402).pop()
console.log(nip19.naddrEncode({ kind: 30402, pubkey: p.pubkey, identifier: p.tags.find((t: string[]) => t[0] === "d")[1] }))
