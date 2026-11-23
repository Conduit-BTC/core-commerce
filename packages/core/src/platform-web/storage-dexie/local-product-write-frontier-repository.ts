import { db } from "./database"

export function getLocalProductWriteFrontierRow(addressId: string) {
  return db.localProductWriteFrontiers.get(addressId)
}
