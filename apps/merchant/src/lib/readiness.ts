import type { MerchantSetupReadiness } from "@conduit/core"

export function getMerchantPrivateInboxReadinessPresentation(
  readiness: Pick<
    MerchantSetupReadiness,
    "privateInboxCheckEnabled" | "privateInboxStatus" | "privateInboxStale"
  >
): {
  label: string
  variant: "success" | "warning" | "info" | "neutral"
} {
  if (!readiness.privateInboxCheckEnabled) {
    return { label: "Set up network", variant: "neutral" }
  }

  if (
    readiness.privateInboxStale &&
    (readiness.privateInboxStatus === "ready" ||
      readiness.privateInboxStatus === "signed_empty" ||
      readiness.privateInboxStatus === "malformed")
  ) {
    return { label: "Needs a fresh check", variant: "warning" }
  }

  switch (readiness.privateInboxStatus) {
    case "ready":
      return { label: "Ready", variant: "success" }
    case "loading":
      return { label: "Checking", variant: "info" }
    case "not_observed":
      return { label: "Needs setup", variant: "warning" }
    case "signed_empty":
      return { label: "Needs restore", variant: "warning" }
    case "malformed":
      return { label: "Needs repair", variant: "warning" }
    case "lookup_partial":
      return { label: "Check incomplete", variant: "neutral" }
    case "lookup_unavailable":
      return { label: "Check unavailable", variant: "neutral" }
  }
}
