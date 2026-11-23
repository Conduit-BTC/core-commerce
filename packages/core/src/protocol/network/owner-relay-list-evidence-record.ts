// Owner relay-list evidence records: the account pubkey rule, the record clone and the verification-unavailable error.

import type {
  NormalizedOwnerRelayListPubkey,
  OwnerRelayListEvidenceRecord,
} from "./model"

const HEX_PUBKEY = /^[0-9a-f]{64}$/

export function normalizeOwnerRelayListPubkey(
  pubkey: string
): NormalizedOwnerRelayListPubkey | null {
  const normalized = pubkey.trim().toLowerCase()
  return HEX_PUBKEY.test(normalized)
    ? (normalized as NormalizedOwnerRelayListPubkey)
    : null
}

export function cloneRecord(
  record: OwnerRelayListEvidenceRecord
): OwnerRelayListEvidenceRecord {
  const cloned = structuredClone(record)
  if (record.current && cloned.current) {
    cloned.current.signedEvent = record.current.signedEvent
  }
  if (record.lastUsable && cloned.lastUsable) {
    cloned.lastUsable.signedEvent = record.lastUsable.signedEvent
  }
  if (record.pendingDistribution && cloned.pendingDistribution) {
    cloned.pendingDistribution.signedEvent =
      record.pendingDistribution.signedEvent
  }
  return cloned
}

export class OwnerRelayListEvidenceUnavailableError extends Error {
  constructor() {
    super("Retained owner relay-list verification is unavailable")
    this.name = "OwnerRelayListEvidenceUnavailableError"
  }
}
