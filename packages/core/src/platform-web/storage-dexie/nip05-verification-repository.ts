import type { Nip05VerificationCache } from "../../engine/ports/nip05-verification-cache"
import { db } from "./database"

export function dexieNip05VerificationCache(): Nip05VerificationCache | null {
  if (typeof window === "undefined") return null

  return {
    get: (id) => db.nip05Verifications.get(id),
    put: (row) => db.nip05Verifications.put(row).then(() => undefined),
  }
}
