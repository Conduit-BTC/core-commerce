/**
 * Merchant readiness utilities.
 *
 * Defines what "complete" means for each setup area and provides
 * helpers to compute readiness state from profile / localStorage data.
 */
import {
  CONDUIT_DEFAULT_SHIPPING_OPTION_D_TAG,
  type ParsedShippingOption,
} from "../shipping/shipping-option"
import { SHIPPING_COUNTRIES } from "../shipping/countries"
import { isValidLud16Address } from "./lightning-invoice"
import type { Profile } from "../identity/model"
import type {
  ShippingCountryConfig,
  ShippingConfig,
} from "../shipping/merchant-shipping-config"

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

/**
 * A merchant profile is considered complete when it has at minimum:
 * - a display name or name
 * - an about / bio
 * - a profile picture URL
 */
export function isProfileComplete(
  profile: Profile | null | undefined
): boolean {
  if (!profile) return false
  const hasName = !!(profile.displayName?.trim() || profile.name?.trim())
  const hasAbout = !!profile.about?.trim()
  const hasPicture = !!profile.picture?.trim()
  return hasName && hasAbout && hasPicture
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export const NWC_URI_STORAGE_KEY = "conduit:merchant:nwc_uri"
export const MERCHANT_READINESS_STORAGE_EVENT =
  "conduit:merchant-readiness-storage"

export type MerchantPaymentCapability =
  "not_ready" | "invoice_only" | "direct_payment"

/**
 * Payments are considered complete when the merchant has a public Lightning
 * Address set in their Nostr profile. NWC is private invoice automation and
 * does not make a merchant publicly direct-payment eligible by itself.
 */
export function isPaymentsComplete(
  profile: Profile | null | undefined
): boolean {
  if (!profile) return false
  return profile.lud16 ? isValidLud16Address(profile.lud16) : false
}

export function getNwcUriStorageKey(
  pubkey: string | null | undefined
): string | null {
  const normalizedPubkey = pubkey?.trim()
  if (!normalizedPubkey) return null
  return `${NWC_URI_STORAGE_KEY}:${normalizedPubkey}`
}

// ---------------------------------------------------------------------------
// Shipping
// ---------------------------------------------------------------------------

export const SHIPPING_STORAGE_KEY = "conduit:merchant:shipping_config"

export function getShippingStorageKey(
  pubkey: string | null | undefined
): string {
  const normalizedPubkey = pubkey?.trim()
  return normalizedPubkey
    ? `${SHIPPING_STORAGE_KEY}:${normalizedPubkey}`
    : SHIPPING_STORAGE_KEY
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) =>
    typeof item === "string" && item.trim() ? [item.trim()] : []
  )
}

function normalizeShippingConfig(value: unknown): ShippingConfig {
  if (!value || typeof value !== "object") return { countries: [] }
  const maybeConfig = value as { countries?: unknown; shipsFrom?: unknown }
  if (!Array.isArray(maybeConfig.countries)) return { countries: [] }

  return {
    ...(Object.hasOwn(maybeConfig, "shipsFrom")
      ? {
          shipsFrom:
            maybeConfig.shipsFrom &&
            typeof maybeConfig.shipsFrom === "object" &&
            typeof (maybeConfig.shipsFrom as { location?: unknown })
              .location === "string" &&
            !!(maybeConfig.shipsFrom as { location: string }).location.trim() &&
            typeof (maybeConfig.shipsFrom as { geohash?: unknown }).geohash ===
              "string" &&
            /^[0123456789bcdefghjkmnpqrstuvwxyz]{4}$/.test(
              (maybeConfig.shipsFrom as { geohash: string }).geohash
            )
              ? (maybeConfig.shipsFrom as { location: string; geohash: string })
              : null,
        }
      : {}),
    countries: maybeConfig.countries.flatMap(
      (item): ShippingCountryConfig[] => {
        if (!item || typeof item !== "object") return []
        const maybeCountry = item as {
          code?: unknown
          name?: unknown
          restrictTo?: unknown
          exclude?: unknown
        }
        if (typeof maybeCountry.code !== "string") return []
        const code = maybeCountry.code.trim().toUpperCase()
        if (!code) return []
        const country = SHIPPING_COUNTRIES.find((entry) => entry.code === code)
        return [
          {
            code,
            name:
              typeof maybeCountry.name === "string" && maybeCountry.name.trim()
                ? maybeCountry.name.trim()
                : (country?.name ?? code),
            restrictTo: toStringArray(maybeCountry.restrictTo),
            exclude: toStringArray(maybeCountry.exclude),
          },
        ]
      }
    ),
  }
}

export function parseShippingConfig(
  raw: string | null | undefined
): ShippingConfig {
  if (!raw) return { countries: [] }

  try {
    return normalizeShippingConfig(JSON.parse(raw) as unknown)
  } catch {
    return { countries: [] }
  }
}

export function isShippingComplete(config: ShippingConfig): boolean {
  return config.countries.length > 0
}

export function shippingOptionToConfig(
  option: ParsedShippingOption
): ShippingConfig {
  return {
    countries: option.countryRules.map((rule) => {
      const country = SHIPPING_COUNTRIES.find(
        (item) => item.code === rule.code.toUpperCase()
      )
      return {
        code: rule.code.toUpperCase(),
        name: country?.name ?? rule.name,
        restrictTo: rule.restrictTo,
        exclude: rule.exclude,
      }
    }),
  }
}

export function selectConduitShippingOption(
  options: readonly ParsedShippingOption[] | null | undefined
): ParsedShippingOption | null {
  if (!options || options.length === 0) return null
  return (
    options.find(
      (option) => option.dTag === CONDUIT_DEFAULT_SHIPPING_OPTION_D_TAG
    ) ?? null
  )
}

export function serializeShippingConfig(config: ShippingConfig): string {
  return JSON.stringify(normalizeShippingConfig(config))
}

export function isStoredShippingConfigAuthoritative(
  rawStoredConfig: string | null
): boolean {
  if (rawStoredConfig === null) return false

  try {
    const parsed = JSON.parse(rawStoredConfig) as { countries?: unknown }
    if (!Array.isArray(parsed?.countries)) return false
    if (parsed.countries.length === 0) return true

    return normalizeShippingConfig(parsed).countries.length > 0
  } catch {
    return false
  }
}

export function shouldHydrateShippingConfig(
  rawStoredConfig: string | null,
  remoteConfig: ShippingConfig | null
): remoteConfig is ShippingConfig {
  return (
    !isStoredShippingConfigAuthoritative(rawStoredConfig) &&
    remoteConfig !== null
  )
}
