// Publishes one sample product to the local relay started by `bun run relay`
// and prints its page. The relay address is fixed to this machine on purpose:
// test listings must never go to a public relay. Each run signs with a new
// throwaway key, so each run is a new seller.
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  nip19,
} from "nostr-tools"
import { Relay } from "nostr-tools/relay"

const LOCAL_RELAY = "ws://127.0.0.1:7777"
const secretKey = generateSecretKey()
const event = finalizeEvent(
  {
    kind: 30402,
    created_at: Math.floor(Date.now() / 1000),
    content: "A sample listing for trying the shop on a local relay.",
    tags: [
      ["d", `sample-${Date.now()}`],
      ["title", "Sample Product"],
      ["price", "5", "USD"],
      ["summary", "A sample listing on the local relay."],
      ["t", "sample"],
      // A listing needs a public http(s) image to be shown (local addresses
      // do not count). The page loads it from this host.
      [
        "image",
        "https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?auto=format&fit=crop&w=1200&q=60",
        "1200x800",
      ],
    ],
  },
  secretKey
)

const relay = await Relay.connect(LOCAL_RELAY)
await relay.publish(event)
relay.close()

const pubkey = getPublicKey(secretKey)
const address = nip19.naddrEncode({
  kind: 30402,
  pubkey,
  identifier: event.tags[0]![1]!,
})
console.log(`Published to ${LOCAL_RELAY}`)
console.log(`Seller public key: ${pubkey}`)
console.log(`Product page: http://localhost:3000/products/${address}`)
