// Merchant shipping settings document: the settings types, the versioned document codec and the newest-event selection for one merchant.

import { SHIPPING_COUNTRIES } from "./countries"
import {
  compareReplaceableEventFrontiers,
  EVENT_KINDS,
  type SignedPublicNostrEvent,
} from "../kernel"

export const MERCHANT_SHIPPING_SETTINGS_D_TAG =
  "conduit/merchant-shipping-settings"
const FORMAT = "conduit-merchant-shipping-settings"
const VERSION = 1
const GEOHASH = /^[0123456789bcdefghjkmnpqrstuvwxyz]{4}$/
const PUBKEY = /^[0-9a-f]{64}$/i
const acceptedCountries = new Map(
  SHIPPING_COUNTRIES.map((country) => [country.code, country.name])
)

export interface MerchantShippingArea {
  location: string
  geohash: string
}

export interface MerchantShippingCountry {
  code: string
  name: string
  restrictTo: string[]
  exclude: string[]
}

export interface MerchantShippingSettings {
  countries: MerchantShippingCountry[]
  shipsFrom: MerchantShippingArea | null
}

export interface MerchantShippingRevision {
  eventId: string
  createdAt: number
}

export type MerchantShippingReadResult =
  | {
      state: "found"
      settings: MerchantShippingSettings
      revision: MerchantShippingRevision
      coverageComplete: boolean
      /** Stronger durable evidence was not confirmed by this relay read. */
      retained?: true
    }
  | { state: "not_found" }
  | {
      state: "unavailable"
      reason:
        | "relay_read"
        | "invalid_document"
        | "evidence_storage"
        | "verification_unavailable"
    }

export function ownerPubkey(pubkey: string): string {
  const owner = pubkey.trim().toLowerCase()
  if (!PUBKEY.test(owner))
    throw new Error("Connected merchant identity is invalid.")
  return owner
}

export function parseMerchantShippingSettings(
  input: unknown
): MerchantShippingSettings {
  if (!input || typeof input !== "object")
    throw new Error("Invalid shipping settings")
  const document = input as Record<string, unknown>
  if (
    document.format !== FORMAT ||
    document.version !== VERSION ||
    !Array.isArray(document.countries)
  )
    throw new Error("Unsupported shipping settings")
  const countries: MerchantShippingCountry[] = []
  const seen = new Set<string>()
  for (const item of document.countries) {
    if (!item || typeof item !== "object")
      throw new Error("Invalid destination")
    const country = item as Record<string, unknown>
    const code = country.code
    if (
      typeof code !== "string" ||
      !acceptedCountries.has(code) ||
      seen.has(code)
    )
      throw new Error("Invalid destination country")
    if (
      !Array.isArray(country.restrictTo) ||
      !Array.isArray(country.exclude) ||
      [...country.restrictTo, ...country.exclude].some(
        (value) =>
          typeof value !== "string" || !value.trim() || value.length > 64
      )
    )
      throw new Error("Invalid postal rule")
    seen.add(code)
    countries.push({
      code,
      name: acceptedCountries.get(code)!,
      restrictTo: country.restrictTo,
      exclude: country.exclude,
    })
  }
  const area = document.shipsFrom
  if (
    area !== null &&
    (!area ||
      typeof area !== "object" ||
      typeof (area as Record<string, unknown>).location !== "string" ||
      !(area as { location: string }).location.trim() ||
      (area as { location: string }).location.length > 240 ||
      typeof (area as Record<string, unknown>).geohash !== "string" ||
      !GEOHASH.test((area as { geohash: string }).geohash))
  )
    throw new Error("Invalid ships from area")
  return { countries, shipsFrom: area as MerchantShippingArea | null }
}

export function serializeMerchantShippingSettings(
  settings: MerchantShippingSettings
): string {
  const normalized = parseMerchantShippingSettings({
    format: FORMAT,
    version: VERSION,
    ...settings,
  })
  return JSON.stringify({ format: FORMAT, version: VERSION, ...normalized })
}

export function selectMerchantShippingEvent(
  events: readonly SignedPublicNostrEvent[],
  pubkey: string
): SignedPublicNostrEvent | null {
  const owner = ownerPubkey(pubkey)
  return (
    events
      .filter(
        (event) =>
          event.kind === EVENT_KINDS.APPLICATION_DATA &&
          event.pubkey.toLowerCase() === owner &&
          event.tags.filter((tag) => tag[0] === "d").length === 1 &&
          event.tags.some(
            (tag) =>
              tag[0] === "d" && tag[1] === MERCHANT_SHIPPING_SETTINGS_D_TAG
          )
      )
      .sort(
        (a, b) =>
          -compareReplaceableEventFrontiers(
            { createdAt: a.created_at, eventId: a.id },
            { createdAt: b.created_at, eventId: b.id }
          )
      )[0] ?? null
  )
}
