import type { CachedNip05Verification } from "../../protocol/identity"

export type Nip05VerificationCache = {
  get: (id: string) => Promise<CachedNip05Verification | undefined>
  put: (row: CachedNip05Verification) => Promise<void>
}
