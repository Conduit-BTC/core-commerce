import type { OrderLifecycle } from "./model"

export function getNextOrderPaymentLeaseExpiry(
  lifecycles: OrderLifecycle[],
  now = Date.now()
): number | null {
  return lifecycles.reduce<number | null>((earliest, lifecycle) => {
    const sharesOwner =
      !!lifecycle.paymentClaimId &&
      lifecycle.paymentClaimId === lifecycle.proofDeliveryClaimId
    const candidateExpiries =
      sharesOwner &&
      typeof lifecycle.paymentClaimLeaseExpiresAt === "number" &&
      typeof lifecycle.proofDeliveryClaimLeaseExpiresAt === "number"
        ? [
            Math.max(
              lifecycle.paymentClaimLeaseExpiresAt,
              lifecycle.proofDeliveryClaimLeaseExpiresAt
            ),
          ]
        : [
            lifecycle.paymentClaimLeaseExpiresAt,
            lifecycle.proofDeliveryClaimLeaseExpiresAt,
          ]
    const futureExpiries = candidateExpiries.filter(
      (expiresAt): expiresAt is number =>
        typeof expiresAt === "number" &&
        Number.isFinite(expiresAt) &&
        expiresAt > now
    )
    if (futureExpiries.length === 0) return earliest
    const lifecycleExpiry = Math.min(...futureExpiries)
    return earliest === null
      ? lifecycleExpiry
      : Math.min(earliest, lifecycleExpiry)
  }, null)
}
