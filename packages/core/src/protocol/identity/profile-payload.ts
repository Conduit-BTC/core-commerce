// Profile payload rules: NIP-01 content building, update payloads, address choice and form reconciliation.
import type { SignedPublicNostrEvent } from "../kernel"
import type { CachedProfile, Profile } from "./model"
import type { ProfileFormValues } from "./profile-schema"
import { normalizePublicMediaUrl } from "../network"
import { countMeaningfulProfileFields } from "../kernel"

const PROFILE_CONTENT_FIELDS = [
  ["name", "name"],
  ["displayName", "display_name"],
  ["about", "about"],
  ["picture", "picture"],
  ["banner", "banner"],
  ["nip05", "nip05"],
  ["lud16", "lud16"],
  ["website", "website"],
] as const satisfies readonly [keyof Omit<Profile, "pubkey">, string][]

export function hasOwnProfileField(
  profile: Omit<Profile, "pubkey">,
  field: keyof Omit<Profile, "pubkey">
): boolean {
  return Object.prototype.hasOwnProperty.call(profile, field)
}

function setProfileContentField(
  content: Record<string, unknown>,
  key: string,
  value: string | undefined
): void {
  if (value) {
    content[key] = value
    return
  }

  delete content[key]
}

function hasNonRoundTrippableJsonNumber(content: string): boolean {
  let inString = false
  let escaped = false

  for (let index = 0; index < content.length; index += 1) {
    const character = content[index]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (character === "\\") {
        escaped = true
      } else if (character === '"') {
        inString = false
      }
      continue
    }

    if (character === '"') {
      inString = true
      continue
    }
    if (character !== "-" && (character < "0" || character > "9")) continue

    const token = content
      .slice(index)
      .match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/)?.[0]
    if (!token) continue
    if (JSON.stringify(Number(token)) !== token) return true
    index += token.length - 1
  }

  return false
}

function parseProfilePublishContent(content: string | null | undefined): {
  content: Record<string, unknown>
  validObject: boolean
} {
  if (!content) return { content: {}, validObject: false }
  const parse = JSON.parse as (
    text: string,
    reviver: (
      key: string,
      value: unknown,
      context?: { source?: string }
    ) => unknown
  ) => unknown
  const rawJSON = (
    JSON as typeof JSON & { rawJSON?: (source: string) => unknown }
  ).rawJSON
  const hasNonRoundTrippableNumber = hasNonRoundTrippableJsonNumber(content)
  let observedNumberSource = false
  let cannotPreserveNumber = false

  try {
    const parsed = parse(content, (_key, value, context) => {
      if (typeof value === "number" && context?.source) {
        observedNumberSource = true
        if (JSON.stringify(value) !== context.source) {
          if (rawJSON) return rawJSON(context.source)
          cannotPreserveNumber = true
        }
      }
      return value
    })
    if (hasNonRoundTrippableNumber && !observedNumberSource) {
      cannotPreserveNumber = true
    }
    if (cannotPreserveNumber) {
      throw new Error("This browser cannot preserve profile numeric metadata")
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { content: {}, validObject: false }
    }
    return {
      content: Object.fromEntries(Object.entries(parsed)),
      validObject: true,
    }
  } catch (error) {
    if (cannotPreserveNumber) throw error
    return { content: {}, validObject: false }
  }
}

export function buildNip01ProfileContent(
  profile: Omit<Profile, "pubkey">
): Record<string, string> {
  const content: Record<string, string> = {}
  for (const [profileField, contentKey] of PROFILE_CONTENT_FIELDS) {
    setProfileContentField(content, contentKey, profile[profileField])
  }
  return content
}

export function buildProfileUpdatePayload(
  profile: Omit<Profile, "pubkey">,
  latestProfile?: Profile | null
): Omit<Profile, "pubkey"> {
  return Object.fromEntries(
    PROFILE_CONTENT_FIELDS.flatMap(([profileField]) => {
      if (!hasOwnProfileField(profile, profileField)) return []
      const nextValue = profile[profileField] || undefined
      const latestValue = latestProfile?.[profileField] || undefined
      return nextValue === latestValue ? [] : [[profileField, nextValue]]
    })
  ) as Omit<Profile, "pubkey">
}

/** Profile details never own the public receiving address; Wallets owns it. */
export function buildProfileDetailsUpdatePayload(
  profile: Omit<Profile, "pubkey">,
  latestProfile?: Profile | null
): Omit<Profile, "pubkey"> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- existing code; core was not linted before the restructure
  const { lud16: _address, ...details } = profile
  return buildProfileUpdatePayload(details, latestProfile)
}

export class ProfileAddressChangedError extends Error {
  constructor() {
    super(
      "Your public Lightning address changed. Review the current address before replacing it."
    )
    this.name = "ProfileAddressChangedError"
  }
}

/** Select the reviewed receiving field without treating whitespace as an address. */
export function getProfileLightningAddress(
  profile: { lud16?: unknown; lud06?: unknown } | null | undefined
): string {
  const lud16 = typeof profile?.lud16 === "string" ? profile.lud16.trim() : ""
  if (lud16) return lud16
  return typeof profile?.lud06 === "string" ? profile.lud06.trim() : ""
}

function normalizeProfileAddressChoice(value: string): string {
  const trimmed = value.trim()
  // Lightning addresses and bech32 LNURLs are case-insensitive. Legacy URLs
  // retain case-sensitive paths; an old invalid value must still be removable.
  return /^https?:\/\//i.test(trimmed) ? trimmed : trimmed.toLowerCase()
}

export function assertProfileAddressChoice(
  content: string | undefined,
  expected: string
): void {
  const current: Record<string, unknown> | null = content
    ? parseProfilePublishContent(content).content
    : {}
  const address = getProfileLightningAddress(current)
  if (
    normalizeProfileAddressChoice(address) !==
    normalizeProfileAddressChoice(expected)
  )
    throw new ProfileAddressChangedError()
}

/** Rebase unchanged details onto the latest projection while retaining local edits. */
export function reconcileProfileFormDraft(
  draft: ProfileFormValues,
  editBaseline: ProfileFormValues,
  latest: ProfileFormValues
): ProfileFormValues {
  return Object.fromEntries(
    PROFILE_CONTENT_FIELDS.map(([field]) => [
      field,
      draft[field] === editBaseline[field] ? latest[field] : draft[field],
    ])
  ) as ProfileFormValues
}

export function buildNip01ProfilePublishContent({
  profile,
  latestProfile,
  latestContent,
}: {
  profile: Omit<Profile, "pubkey">
  latestProfile?: Profile
  latestContent?: string
}): Record<string, unknown> {
  const hasProfileInput = PROFILE_CONTENT_FIELDS.some(([profileField]) =>
    hasOwnProfileField(profile, profileField)
  )

  if (!hasProfileInput) return buildNip01ProfileContent(profile)

  const parsedLatestContent = latestContent
    ? parseProfilePublishContent(latestContent)
    : undefined
  // A malformed latest frontier is not an implicit request to erase the
  // owner's last readable identity. Rebuild a valid object from the safe
  // projection shown in the repair form, then apply the explicit edits. A
  // valid signed empty object remains authoritative and does not take this
  // fallback.
  const content = parsedLatestContent?.validObject
    ? parsedLatestContent.content
    : buildNip01ProfileContent(latestProfile ?? {})
  for (const [profileField, contentKey] of PROFILE_CONTENT_FIELDS) {
    if (!hasOwnProfileField(profile, profileField)) continue
    if (profileField === "displayName") delete content.displayName
    let value = profile[profileField]
    if (
      (profileField === "picture" || profileField === "banner") &&
      value?.trim()
    ) {
      const safeUrl = normalizePublicMediaUrl(value)
      if (!safeUrl) {
        throw new Error(
          `Profile ${profileField} URL must use a public http or https destination`
        )
      }
      value = safeUrl
    }
    setProfileContentField(content, contentKey, value)
  }

  return content
}

export function shouldEnforceNip01ProfileMinimumFields({
  content,
}: {
  content: Record<string, unknown>
  latestContent?: Record<string, unknown>
}): boolean {
  return countMeaningfulProfileFields(JSON.stringify(content)) <= 1
}

export function getNextProfileEventCreatedAt(
  latestCreatedAt: number | undefined,
  nowMs = Date.now()
): number {
  const nowSeconds = Math.floor(nowMs / 1_000)
  if (
    typeof latestCreatedAt !== "number" ||
    !Number.isSafeInteger(latestCreatedAt) ||
    latestCreatedAt < 0
  ) {
    return nowSeconds
  }
  return Math.max(nowSeconds, latestCreatedAt + 1)
}

export class ProfilePublishSupersededError extends Error {
  readonly code = "profile_publish_superseded" as const

  constructor() {
    super(
      "Another profile update took precedence while this one was publishing. The retained profile was kept; review it and retry."
    )
    this.name = "ProfilePublishSupersededError"
  }
}

export function assertProfilePublishRetained(
  retainedProfile:
    Pick<CachedProfile, "eventId" | "eventCreatedAt"> | undefined,
  publishedEvent: Pick<SignedPublicNostrEvent, "id" | "created_at">
): void {
  if (
    retainedProfile?.eventId !== publishedEvent.id ||
    retainedProfile.eventCreatedAt !== publishedEvent.created_at
  ) {
    throw new ProfilePublishSupersededError()
  }
}

export type PublishProfileOptions = {
  authenticatedPubkey?: string | null
  shouldContinue?: () => boolean
  expectedLightningAddress?: string
}
