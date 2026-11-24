import {
  sameSignedPublicEvent,
  type SignedPublicNostrEvent,
} from "../../protocol/kernel"
import type { CachedShippingOptionFrontier } from "../../protocol/shipping"
import { db } from "./database"

export function bulkGetShippingOptionFrontierRows(
  coordinates: readonly string[]
) {
  return db.shippingOptionFrontiers.bulkGet([...coordinates])
}

export function mergeObservedShippingOptionFrontiersTransaction(
  helpers: {
    selectShippingOptionFrontierUpdates: (
      coordinates: readonly string[],
      observedEvents: readonly SignedPublicNostrEvent[],
      existingRows: readonly CachedShippingOptionFrontier[]
    ) => {
      selectedRows: CachedShippingOptionFrontier[]
      updatedRows: CachedShippingOptionFrontier[]
    }
  },
  coordinates: readonly string[],
  priorRows: CachedShippingOptionFrontier[],
  priorByCoordinate: Map<string, CachedShippingOptionFrontier>,
  volatileEvents: SignedPublicNostrEvent[],
  admittedPrior: CachedShippingOptionFrontier[]
) {
  const { selectShippingOptionFrontierUpdates } = helpers
  return db.transaction("rw", db.shippingOptionFrontiers, async () => {
    const existing = (
      await db.shippingOptionFrontiers.bulkGet([...coordinates])
    ).filter((row): row is CachedShippingOptionFrontier => row !== undefined)
    if (
      existing.length !== priorRows.length ||
      existing.some((row) => {
        const prior = priorByCoordinate.get(row.coordinate)
        return (
          !prior ||
          row.signedEvents.length !== prior.signedEvents.length ||
          row.signedEvents.some(
            (event, index) =>
              !sameSignedPublicEvent(event, prior.signedEvents[index]!)
          )
        )
      })
    )
      throw new Error("Fixed shipping option frontier changed during read")
    const selected = selectShippingOptionFrontierUpdates(
      coordinates,
      volatileEvents,
      admittedPrior
    )
    if (selected.updatedRows.length > 0) {
      await db.shippingOptionFrontiers.bulkPut(selected.updatedRows)
    }
    return selected.selectedRows
  })
}
