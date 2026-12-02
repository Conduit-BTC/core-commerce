import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useAuth } from "./AuthContext"
import { useProfile } from "./useProfile"
import { useUpdateProfile } from "./useUpdateProfile"
import { isValidLud16Address } from "../protocol/checkout"
import { getProfileLightningAddress } from "../protocol/identity/profile-payload"
import { config } from "../config"

export interface WalletAddressSuggestion {
  address: string
  ownerPubkey: string
  authGeneration: number
}

/** Wallet address ownership and the account's public address are independent. */
export function useWalletAddress({
  suggestion,
  onDismiss,
  appId,
}: {
  suggestion: WalletAddressSuggestion | null
  onDismiss(): void
  appId: "market" | "merchant"
}) {
  const auth = useAuth()
  const owner = auth.accountPubkey
  const generation = auth.authGeneration
  const current = () =>
    auth.isAuthGenerationCurrent(generation) &&
    auth.isAccountIdentityCurrent(owner ?? "")
  const profile = useProfile(owner, {
    accountPubkey: owner,
    authenticatedPubkey: auth.signerReadiness === "ready" ? owner : null,
    requireCompleteEvidence: true,
    evidenceScope: "profile_edit",
    shouldContinue: current,
  })
  const raw = profile.profileContext?.frontier?.rawContent
  let existing = getProfileLightningAddress(profile.evidenceData)
  try {
    if (!existing && raw) {
      existing = getProfileLightningAddress(JSON.parse(raw))
    }
  } catch {
    /* Malformed evidence cannot authorize an address update. */
  }
  const publisher = useUpdateProfile(appId, {
    authenticatedPubkey: owner,
    authGeneration: generation,
    shouldContinue: current,
    expectedLightningAddress: existing,
  })
  const [draft, setDraft] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const scopedSuggestion =
    suggestion?.ownerPubkey === owner &&
    suggestion.authGeneration === generation
      ? suggestion
      : null
  const scope = `${owner}:${generation}`
  const viewScope = useRef(scope)
  useLayoutEffect(() => {
    viewScope.current = scope
  }, [scope])
  const context = profile.profileContext
  const confirmed =
    !!context &&
    ((context.frontier?.validity === "valid" &&
      context.freshness === "observed") ||
      (!context.frontier &&
        context.readComplete &&
        context.freshness === "unobserved" &&
        context.persistence !== "unavailable"))
  useEffect(() => {
    setDraft(existing)
    setError(null)
    setSaved(false)
  }, [existing, owner, generation])
  const save = async (address: string) => {
    if (!owner || !current() || publisher.isPending) return false
    // Published as typed: a provider may read the name case-sensitively.
    // Every check that compares addresses ignores case.
    address = address.trim()
    setSaved(false)
    if (address && !isValidLud16Address(address)) {
      setError("Enter a Lightning address, such as name@example.com.")
      return false
    }
    // The store's limit for the profile field (profile.maxLengths.lud16).
    const maxLength = config.profile.maxLengths.lud16
    if (address.length > maxLength) {
      setError(
        `Lightning addresses can be at most ${maxLength} characters here.`
      )
      return false
    }
    const expectedScope = scope
    setError(null)
    setSaved(false)
    try {
      await publisher.mutateAsync({ lud16: address })
      if (viewScope.current !== expectedScope || !current()) return false
      setDraft(address)
      setSaved(true)
      onDismiss()
      await profile.refetch()
      return true
    } catch (caught) {
      if (viewScope.current !== expectedScope || !current()) return false
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not update your public address."
      )
      await profile.refetch()
      return false
    }
  }
  return {
    owner,
    existing,
    scopedSuggestion,
    confirmed,
    pending: publisher.isPending,
    signerReady: auth.signerReadiness === "ready",
    draft,
    setDraft,
    saved,
    setSaved,
    error,
    save,
    onDismiss,
  }
}
export type WalletAddressController = ReturnType<typeof useWalletAddress>
