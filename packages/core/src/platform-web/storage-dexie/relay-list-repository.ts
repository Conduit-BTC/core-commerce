import {
  fromCachedRow,
  preferFetchedRelayList,
  toCachedRow,
  type RelayList,
} from "../../protocol/network/cached-relay-list"
import { db } from "./database"

export function loadCachedRelayListRow(pubkey: string) {
  return db.relayLists.get(pubkey)
}

export function retainStrongestRelayListTransaction(fetched: RelayList) {
  return db.transaction("rw", db.relayLists, async () => {
    const currentRow = await db.relayLists.get(fetched.pubkey)
    const current = currentRow ? fromCachedRow(currentRow) : undefined
    const winner = preferFetchedRelayList(fetched, current)
    if (winner === fetched) {
      await db.relayLists.put(toCachedRow(fetched))
    }
    return winner
  })
}
