// Shopper preset rules: document and envelope schemas, codec, password rules, argon2id/xchacha20 decryption and latest-event selection.
import type { SignedPublicNostrEvent } from "../kernel"
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js"
import { argon2idAsync } from "@noble/hashes/argon2.js"
import { z } from "zod"
import {
  DEFAULT_SHOPPER_PRICE_PREFERENCE,
  SUPPORTED_SHOPPER_DISPLAY_CURRENCIES,
  type ShopperPricePreference,
} from "../pricing"
import { SHIPPING_COUNTRIES } from "../shipping"
import { EVENT_KINDS } from "../kernel"
import { normalizeHexPubkey } from "../kernel/pubkey"

export const SHOPPER_PRESETS_D_TAG = "conduit/shopper-presets"
export const SHOPPER_PRESETS_FORMAT = "nostr-shopper-presets"
export const SHOPPER_PRESETS_VERSION = 1
export const SHOPPER_PRESETS_KDF = {
  memoryKiB: 19_456,
  iterations: 2,
  parallelism: 1,
  keyLength: 32,
  saltLength: 16,
} as const
export const SHOPPER_PRESETS_NONCE_LENGTH = 24
export const MAX_SHOPPER_PRESETS_PLAINTEXT_BYTES = 8_192
export const MAX_SHOPPER_PRESETS_ENVELOPE_BYTES = 16_384
export const SHOPPER_PRESET_PASSWORD_MIN_CHARACTERS = 16
export const SHOPPER_PRESET_PASSWORD_MAX_BYTES = 1_024

export const SHOPPER_PAYMENT_RAILS = [
  "automatic",
  "nwc",
  "webln",
  "manual",
] as const

export type ShopperPaymentRail = (typeof SHOPPER_PAYMENT_RAILS)[number]

export const countryCodes = new Set(SHIPPING_COUNTRIES.map(({ code }) => code))
const optionalText = (max: number) => z.string().trim().max(max).optional()

export const shopperShippingPresetSchema = z
  .object({
    recipientName: z.string().trim().min(1).max(100),
    addressLine1: z.string().trim().min(1).max(200),
    addressLine2: optionalText(200),
    city: z.string().trim().min(1).max(100),
    stateOrRegion: optionalText(100),
    postalCode: z.string().trim().min(1).max(32),
    country: z
      .string()
      .trim()
      .toUpperCase()
      .refine((country) => countryCodes.has(country), "Unsupported country"),
    email: optionalText(320),
    phone: optionalText(80),
  })
  .strict()

export type ShopperShippingPreset = z.infer<typeof shopperShippingPresetSchema>

export const shopperPresetsDocumentSchema = z
  .object({
    format: z.literal(SHOPPER_PRESETS_FORMAT),
    version: z.literal(SHOPPER_PRESETS_VERSION),
    updatedAt: z.number().int().positive(),
    enabled: z.boolean(),
    shipping: shopperShippingPresetSchema.optional(),
    payment: z
      .object({ preferredRail: z.enum(SHOPPER_PAYMENT_RAILS) })
      .strict()
      .optional(),
    display: z
      .object({
        currency: z.enum(SUPPORTED_SHOPPER_DISPLAY_CURRENCIES),
        bitcoinUnit: z.enum(["bitcoin", "sats"]),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((document, context) => {
    if (document.enabled && !document.shipping) {
      context.addIssue({
        code: "custom",
        path: ["shipping"],
        message: "An active preset requires a shipping address",
      })
    }
    if (
      !document.enabled &&
      (document.shipping || document.payment || document.display)
    ) {
      context.addIssue({
        code: "custom",
        message: "A cleared preset cannot contain shopper data",
      })
    }
  })

export type ShopperPresetsDocument = z.infer<
  typeof shopperPresetsDocumentSchema
>

export type ShopperPresetsValue = {
  shipping: ShopperShippingPreset | null
  preferredRail: ShopperPaymentRail
  display: ShopperPricePreference
}

export const DEFAULT_SHOPPER_PRESETS: ShopperPresetsValue = {
  shipping: null,
  preferredRail: "automatic",
  display: DEFAULT_SHOPPER_PRICE_PREFERENCE,
}

const base64UrlSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid base64url value")

export const shopperPresetsEnvelopeSchema = z
  .object({
    format: z.literal(SHOPPER_PRESETS_FORMAT),
    version: z.literal(SHOPPER_PRESETS_VERSION),
    encryption: z
      .object({
        kdf: z.literal("argon2id"),
        parameters: z
          .object({
            memoryKiB: z.literal(SHOPPER_PRESETS_KDF.memoryKiB),
            iterations: z.literal(SHOPPER_PRESETS_KDF.iterations),
            parallelism: z.literal(SHOPPER_PRESETS_KDF.parallelism),
            keyLength: z.literal(SHOPPER_PRESETS_KDF.keyLength),
          })
          .strict(),
        salt: base64UrlSchema,
        cipher: z.literal("xchacha20-poly1305"),
        nonce: base64UrlSchema,
      })
      .strict(),
    ciphertext: base64UrlSchema,
  })
  .strict()

export type ShopperPresetsEnvelope = z.infer<
  typeof shopperPresetsEnvelopeSchema
>

export type ShopperPresetsRevision = { eventId: string; createdAt: number }

export type ShopperPresetsReadResult =
  | {
      state: "found"
      envelope: ShopperPresetsEnvelope
      revision: ShopperPresetsRevision
    }
  | { state: "not_found" }
  | { state: "unavailable"; reason: "relay_read" }
  | {
      state: "unavailable"
      reason: "invalid_envelope"
      revision: ShopperPresetsRevision
    }

export function requireShopperPubkey(pubkey: string): string {
  const normalized = normalizeHexPubkey(pubkey)
  if (!normalized) {
    throw new Error("Connected shopper identity is invalid.")
  }
  return normalized
}

export function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/u, "")
}

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/")
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")
  const binary = atob(padded)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

export function getShopperPresetPasswordError(password: string): string | null {
  if (Array.from(password).length < SHOPPER_PRESET_PASSWORD_MIN_CHARACTERS) {
    return `Password must contain ${SHOPPER_PRESET_PASSWORD_MIN_CHARACTERS} or more characters.`
  }
  if (!/[0-9]/u.test(password)) {
    return "Password must contain at least one number."
  }
  if (byteLength(password) > SHOPPER_PRESET_PASSWORD_MAX_BYTES) {
    return "Password is too long."
  }
  return null
}

function validatePassword(password: string): Uint8Array {
  const error = getShopperPresetPasswordError(password)
  if (error) throw new Error(error)
  const encoded = new TextEncoder().encode(password)
  return encoded
}

export async function deriveShopperPresetsKey(
  password: string,
  salt: Uint8Array
): Promise<Uint8Array> {
  return argon2idAsync(validatePassword(password), salt, {
    m: SHOPPER_PRESETS_KDF.memoryKiB,
    t: SHOPPER_PRESETS_KDF.iterations,
    p: SHOPPER_PRESETS_KDF.parallelism,
    dkLen: SHOPPER_PRESETS_KDF.keyLength,
  })
}

export function parseShopperPresetsEnvelope(
  content: string
): ShopperPresetsEnvelope {
  if (
    byteLength(content) === 0 ||
    byteLength(content) > MAX_SHOPPER_PRESETS_ENVELOPE_BYTES
  ) {
    throw new Error("Invalid shopper preset envelope size")
  }
  const envelope = shopperPresetsEnvelopeSchema.parse(JSON.parse(content))
  const salt = base64UrlToBytes(envelope.encryption.salt)
  const nonce = base64UrlToBytes(envelope.encryption.nonce)
  const ciphertext = base64UrlToBytes(envelope.ciphertext)
  if (bytesToBase64Url(salt) !== envelope.encryption.salt) {
    throw new Error("Invalid shopper preset salt encoding")
  }
  if (bytesToBase64Url(nonce) !== envelope.encryption.nonce) {
    throw new Error("Invalid shopper preset nonce encoding")
  }
  if (bytesToBase64Url(ciphertext) !== envelope.ciphertext) {
    throw new Error("Invalid shopper preset ciphertext encoding")
  }
  if (salt.length !== SHOPPER_PRESETS_KDF.saltLength) {
    throw new Error("Invalid shopper preset salt length")
  }
  if (nonce.length !== SHOPPER_PRESETS_NONCE_LENGTH) {
    throw new Error("Invalid shopper preset nonce length")
  }
  if (ciphertext.length < 16)
    throw new Error("Invalid shopper preset ciphertext")
  return envelope
}

export function serializeShopperPresetsEnvelope(
  envelope: ShopperPresetsEnvelope
): string {
  const parsed = shopperPresetsEnvelopeSchema.parse(envelope)
  return JSON.stringify(parsed)
}

export function parseShopperPresetsPlaintext(
  plaintext: string
): ShopperPresetsDocument {
  if (
    byteLength(plaintext) === 0 ||
    byteLength(plaintext) > MAX_SHOPPER_PRESETS_PLAINTEXT_BYTES
  ) {
    throw new Error("Invalid shopper preset document size")
  }
  return shopperPresetsDocumentSchema.parse(JSON.parse(plaintext))
}

export function getShopperPresetsValue(
  document: ShopperPresetsDocument
): ShopperPresetsValue {
  if (!document.enabled) return DEFAULT_SHOPPER_PRESETS
  return {
    shipping: document.shipping ?? null,
    preferredRail: document.payment?.preferredRail ?? "automatic",
    display: document.display ?? DEFAULT_SHOPPER_PRICE_PREFERENCE,
  }
}

export function getShopperDiscoveryDestination(
  value: ShopperPresetsValue
): { country: string; postalCode: string } | null {
  return value.shipping
    ? { country: value.shipping.country, postalCode: value.shipping.postalCode }
    : null
}

export function buildShopperPresetsDocument({
  value,
  updatedAt,
}: {
  value: ShopperPresetsValue | null
  updatedAt: number
}): ShopperPresetsDocument {
  return shopperPresetsDocumentSchema.parse(
    value
      ? {
          format: SHOPPER_PRESETS_FORMAT,
          version: SHOPPER_PRESETS_VERSION,
          updatedAt,
          enabled: true,
          shipping: value.shipping,
          payment: { preferredRail: value.preferredRail },
          display: value.display,
        }
      : {
          format: SHOPPER_PRESETS_FORMAT,
          version: SHOPPER_PRESETS_VERSION,
          updatedAt,
          enabled: false,
        }
  )
}

export async function decryptShopperPresetsDocument(
  input: ShopperPresetsEnvelope | string,
  password: string
): Promise<ShopperPresetsDocument> {
  const envelope = parseShopperPresetsEnvelope(
    typeof input === "string" ? input : serializeShopperPresetsEnvelope(input)
  )
  const salt = base64UrlToBytes(envelope.encryption.salt)
  const nonce = base64UrlToBytes(envelope.encryption.nonce)
  const ciphertext = base64UrlToBytes(envelope.ciphertext)
  const key = await deriveShopperPresetsKey(password, salt)
  try {
    const plaintext = xchacha20poly1305(key, nonce).decrypt(ciphertext)
    return parseShopperPresetsPlaintext(new TextDecoder().decode(plaintext))
  } finally {
    key.fill(0)
  }
}

function getDTag(event: Pick<SignedPublicNostrEvent, "tags">): string | null {
  return event.tags.find((tag) => tag[0] === "d")?.[1] ?? null
}

export function selectLatestShopperPresetsEvent<
  T extends Pick<
    SignedPublicNostrEvent,
    "id" | "kind" | "pubkey" | "created_at" | "tags"
  >,
>(events: readonly T[], pubkey: string): T | null {
  const owner = requireShopperPubkey(pubkey)
  return (
    events
      .filter(
        (event) =>
          event.kind === EVENT_KINDS.APPLICATION_DATA &&
          event.pubkey.toLowerCase() === owner &&
          getDTag(event) === SHOPPER_PRESETS_D_TAG
      )
      .sort((left, right) => {
        const timestamp = (right.created_at ?? 0) - (left.created_at ?? 0)
        return timestamp !== 0 ? timestamp : left.id.localeCompare(right.id)
      })[0] ?? null
  )
}
