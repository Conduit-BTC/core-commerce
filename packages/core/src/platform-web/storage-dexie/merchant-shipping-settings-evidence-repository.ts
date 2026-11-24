import {
  compareReplaceableEventFrontiers,
  sameSignedPublicEvent,
  type SignedPublicNostrEvent,
} from "../../protocol/kernel"
import { InvalidMerchantShippingEvidenceError } from "../../protocol/shipping/merchant-shipping-settings-evidence"
import { db, type ConduitDB } from "./database"

export function loadMerchantShippingSettingsEvidenceRow(
  owner: string,
  evidenceDb: ConduitDB = db
) {
  return evidenceDb.merchantShippingSettingsEvidence.get(owner)
}

export function retainMerchantShippingEventTransaction(
  owner: string,
  candidate: SignedPublicNostrEvent,
  priorEvent: SignedPublicNostrEvent | null,
  evidenceDb: ConduitDB = db
) {
  return evidenceDb.transaction(
    "rw",
    evidenceDb.merchantShippingSettingsEvidence,
    async () => {
      const stored =
        await evidenceDb.merchantShippingSettingsEvidence.get(owner)
      if (stored) {
        if (
          !priorEvent ||
          !sameSignedPublicEvent(priorEvent, stored.signedEvent)
        )
          throw new InvalidMerchantShippingEvidenceError(
            "Stored shipping settings evidence changed during read."
          )
        if (
          compareReplaceableEventFrontiers(
            { createdAt: candidate.created_at, eventId: candidate.id },
            {
              createdAt: stored.signedEvent.created_at,
              eventId: stored.signedEvent.id,
            }
          ) <= 0
        )
          return priorEvent
      } else if (priorEvent) {
        throw new InvalidMerchantShippingEvidenceError(
          "Stored shipping settings evidence changed during read."
        )
      }
      await evidenceDb.merchantShippingSettingsEvidence.put({
        pubkey: owner,
        signedEvent: candidate,
      })
      return candidate
    }
  )
}
