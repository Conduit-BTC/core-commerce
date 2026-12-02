// Product image plan: the upload limits, target and failure types, the upload target choice, output dimensions and the PNG, JPEG and WebP header inspection.

import {
  normalizeBlossomServerRoot,
  selectMediaServerPreferenceUse,
  type MediaServerDraftRecord,
  type MediaServerPreferenceResolution,
} from "../identity/media-server-list"

export const PRODUCT_IMAGE_UPLOAD_AUTH_TTL_SECONDS = 5 * 60
export const PRODUCT_IMAGE_SIGNER_TIMEOUT_MS = 60_000
export const PRODUCT_IMAGE_UPLOAD_CAPABILITY_TIMEOUT_MS = 5_000
export const PRODUCT_IMAGE_UPLOAD_TIMEOUT_MS = 45_000
export const PRODUCT_IMAGE_VERIFY_TIMEOUT_MS = 30_000
export const MAX_PRODUCT_IMAGE_INPUT_BYTES = 25 * 1024 * 1024
const MAX_PRODUCT_IMAGE_INPUT_DIMENSION = 8_192
const MAX_PRODUCT_IMAGE_DECODED_PIXELS = 40_000_000
const MAX_PRODUCT_IMAGE_OUTPUT_DIMENSION = 4_096
const MAX_PRODUCT_IMAGE_OUTPUT_PIXELS = 16_000_000
export const MAX_PRODUCT_IMAGE_OUTPUT_BYTES = 8 * 1024 * 1024

export type ProductImageUploadTarget =
  | {
      kind: "configured"
      serverUrl: string
    }
  | {
      /** The app's fallback server (setting `media.fallbackServer`). */
      kind: "fallback"
      serverUrl: string
    }
  | {
      kind: "pending"
      reason: "loading" | "lookup_incomplete"
    }
  | {
      kind: "unavailable"
      reason:
        | "disconnected"
        | "malformed_preferences"
        | "no_signer"
        /** The uploader chose no server and the app names no fallback. */
        | "no_media_server"
    }

export type ProductImageUploadPhase =
  "preparing" | "awaiting_signature" | "uploading" | "verifying" | "succeeded"

export type ProductImageUploadFailureCode =
  | "unsupported_type"
  | "input_too_large"
  | "dimensions_too_large"
  | "pixel_limit_exceeded"
  | "decode_failed"
  | "encode_failed"
  | "output_too_large"
  | "target_unavailable"
  | "fallback_limit_reached"
  | "fallback_retry_mismatch"
  | "fallback_guard_unavailable"
  | "signer_rejected"
  | "signer_timeout"
  | "signer_unavailable"
  | "authority_changed"
  | "auth_invalid"
  | "payment_required"
  | "policy_rejected"
  | "size_rejected"
  | "type_rejected"
  | "rate_limited"
  | "upload_timeout"
  | "upload_failed"
  | "descriptor_invalid"
  | "resource_unavailable"
  | "integrity_failed"
  | "cancelled"

export type ProductImageUploadOutcome =
  "not_attempted" | "definitive_rejection" | "ambiguous" | "accepted_unverified"

export class ProductImageUploadError extends Error {
  constructor(
    readonly code: ProductImageUploadFailureCode,
    message: string,
    readonly uploadOutcome: ProductImageUploadOutcome = "not_attempted"
  ) {
    super(message)
    this.name = "ProductImageUploadError"
  }
}

export interface PreparedProductImage {
  blob: Blob
  sha256: string
  size: number
  mimeType: string
}

export interface ProductImageSourceMetadata {
  width: number
  height: number
  animated: boolean
}

export function uploadError(
  code: ProductImageUploadFailureCode,
  message: string,
  outcome: ProductImageUploadOutcome = "not_attempted"
): ProductImageUploadError {
  return new ProductImageUploadError(code, message, outcome)
}

export function normalizedMimeType(value: string | null | undefined): string {
  return (value ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? ""
}

export function getProductImageUploadErrorMessage(
  code: ProductImageUploadFailureCode
): string {
  switch (code) {
    case "unsupported_type":
      return "Choose a JPEG, PNG, or WebP still image."
    case "input_too_large":
      return "That source image is too large to prepare safely."
    case "dimensions_too_large":
      return "That image has dimensions that are too large to prepare safely."
    case "pixel_limit_exceeded":
      return "That image contains too many pixels to prepare safely."
    case "decode_failed":
      return "This app could not read that image on this device."
    case "encode_failed":
      return "This app could not prepare a private local copy of that image."
    case "output_too_large":
      return "The prepared image is still too large to upload."
    case "target_unavailable":
      return "Image upload is unavailable. Add an image URL or repair Network settings."
    case "fallback_limit_reached":
      return "The public fallback permits one file upload for this listing. Add more images by URL or configure a media server."
    case "fallback_retry_mismatch":
      return "Choose the same image you previously tried to upload. A different file cannot replace an upload with an unknown outcome."
    case "fallback_guard_unavailable":
      return "The public fallback could not preserve retry safety on this device. Add by URL or configure a media server."
    case "signer_rejected":
      return "The signer rejected the image upload authorization."
    case "signer_timeout":
      return "The signer did not answer the image upload authorization in time."
    case "signer_unavailable":
      return "Reconnect the external signer, then retry this image."
    case "authority_changed":
      return "The signer or media server authority changed. Review the account and upload target, then retry."
    case "auth_invalid":
      return "The media server rejected the upload authorization."
    case "payment_required":
      return "This media server requires payment for the upload. No payment was made."
    case "policy_rejected":
      return "This media server rejected the image under its upload policy."
    case "size_rejected":
      return "This media server rejected the prepared image size."
    case "type_rejected":
      return "This media server rejected the prepared image type."
    case "rate_limited":
      return "This media server is rate limiting uploads. Retry later."
    case "upload_timeout":
      return "The upload timed out. Retry this image."
    case "upload_failed":
      return "The upload did not finish. Retry this image."
    case "descriptor_invalid":
      return "The media server returned an invalid image record."
    case "resource_unavailable":
      return "The uploaded image could not be retrieved for verification."
    case "integrity_failed":
      return "The uploaded image did not match the prepared local copy."
    case "cancelled":
      return "Image upload cancelled."
  }
}

/**
 * Where an upload goes: the uploader's own first usable media server, or,
 * when they have chosen none, `fallbackServer` (the app's
 * `media.fallbackServer`; null: no upload until they choose one).
 */
export function resolveProductImageUploadTarget(input: {
  owner: string | null
  resolution?: MediaServerPreferenceResolution | null
  localDraft?: MediaServerDraftRecord | null
  signerAvailable: boolean
  fallbackServer: string | null
}): ProductImageUploadTarget {
  if (!input.owner) {
    return { kind: "unavailable", reason: "disconnected" }
  }
  if (!input.signerAvailable) {
    return { kind: "unavailable", reason: "no_signer" }
  }

  const resolution = input.resolution
  if (!resolution) return { kind: "pending", reason: "loading" }

  const preference = selectMediaServerPreferenceUse(resolution)
  if (preference.kind === "configured") {
    const serverUrl = preference.serverUrls
      .map(normalizeBlossomServerRoot)
      .find((server): server is string => !!server)
    return serverUrl
      ? { kind: "configured", serverUrl }
      : { kind: "unavailable", reason: "malformed_preferences" }
  }
  if (preference.kind === "fallback")
    return input.fallbackServer
      ? { kind: "fallback", serverUrl: input.fallbackServer }
      : { kind: "unavailable", reason: "no_media_server" }
  if (preference.kind === "malformed")
    return { kind: "unavailable", reason: "malformed_preferences" }
  return { kind: "pending", reason: "lookup_incomplete" }
}

export function getPreparedProductImageDimensions(input: {
  width: number
  height: number
}): { width: number; height: number } {
  const { width, height } = input
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw uploadError(
      "decode_failed",
      getProductImageUploadErrorMessage("decode_failed")
    )
  }
  if (
    width > MAX_PRODUCT_IMAGE_INPUT_DIMENSION ||
    height > MAX_PRODUCT_IMAGE_INPUT_DIMENSION
  ) {
    throw uploadError(
      "dimensions_too_large",
      getProductImageUploadErrorMessage("dimensions_too_large")
    )
  }
  if (width * height > MAX_PRODUCT_IMAGE_DECODED_PIXELS) {
    throw uploadError(
      "pixel_limit_exceeded",
      getProductImageUploadErrorMessage("pixel_limit_exceeded")
    )
  }

  const scale = Math.min(
    1,
    MAX_PRODUCT_IMAGE_OUTPUT_DIMENSION / width,
    MAX_PRODUCT_IMAGE_OUTPUT_DIMENSION / height,
    Math.sqrt(MAX_PRODUCT_IMAGE_OUTPUT_PIXELS / (width * height))
  )
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

export function invalidSourceImage(): never {
  throw uploadError(
    "decode_failed",
    getProductImageUploadErrorMessage("decode_failed")
  )
}

function matchesAscii(
  bytes: Uint8Array,
  offset: number,
  expected: string
): boolean {
  if (offset < 0 || offset + expected.length > bytes.byteLength) return false
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected.charCodeAt(index)) return false
  }
  return true
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 3 > bytes.byteLength) invalidSourceImage()
  return bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16)
}

function inspectPng(bytes: Uint8Array): ProductImageSourceMetadata {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  if (
    bytes.byteLength < 33 ||
    signature.some((value, index) => bytes[index] !== value) ||
    !matchesAscii(bytes, 12, "IHDR")
  ) {
    invalidSourceImage()
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  let animated = false
  let offset = 8
  while (offset + 12 <= bytes.byteLength) {
    const chunkLength = view.getUint32(offset)
    const chunkEnd = offset + 12 + chunkLength
    if (chunkEnd > bytes.byteLength) invalidSourceImage()
    if (matchesAscii(bytes, offset + 4, "acTL")) animated = true
    offset = chunkEnd
  }
  if (offset !== bytes.byteLength) invalidSourceImage()
  return { width, height, animated }
}

function inspectJpeg(bytes: Uint8Array): ProductImageSourceMetadata {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    invalidSourceImage()
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 2
  while (offset < bytes.byteLength) {
    while (offset < bytes.byteLength && bytes[offset] === 0xff) offset += 1
    if (offset >= bytes.byteLength) break
    const marker = bytes[offset]!
    offset += 1
    if (marker === 0xd9 || marker === 0xda) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > bytes.byteLength) invalidSourceImage()
    const segmentLength = view.getUint16(offset)
    if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) {
      invalidSourceImage()
    }
    const isStartOfFrame =
      marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
    if (isStartOfFrame) {
      if (segmentLength < 7) invalidSourceImage()
      return {
        width: view.getUint16(offset + 5),
        height: view.getUint16(offset + 3),
        animated: false,
      }
    }
    offset += segmentLength
  }
  invalidSourceImage()
}

function inspectWebp(bytes: Uint8Array): ProductImageSourceMetadata {
  if (
    bytes.byteLength < 20 ||
    !matchesAscii(bytes, 0, "RIFF") ||
    !matchesAscii(bytes, 8, "WEBP")
  ) {
    invalidSourceImage()
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const riffSize = view.getUint32(4, true)
  if (riffSize + 8 > bytes.byteLength) invalidSourceImage()
  let width = 0
  let height = 0
  let animated = false
  let offset = 12
  while (offset + 8 <= bytes.byteLength) {
    const chunkSize = view.getUint32(offset + 4, true)
    const dataOffset = offset + 8
    const chunkEnd = dataOffset + chunkSize
    if (chunkEnd > bytes.byteLength) invalidSourceImage()
    if (matchesAscii(bytes, offset, "VP8X")) {
      if (chunkSize < 10) invalidSourceImage()
      animated ||= (bytes[dataOffset]! & 0x02) !== 0
      width = readUint24LE(bytes, dataOffset + 4) + 1
      height = readUint24LE(bytes, dataOffset + 7) + 1
    } else if (matchesAscii(bytes, offset, "VP8 ") && !width) {
      if (
        chunkSize < 10 ||
        bytes[dataOffset + 3] !== 0x9d ||
        bytes[dataOffset + 4] !== 0x01 ||
        bytes[dataOffset + 5] !== 0x2a
      ) {
        invalidSourceImage()
      }
      width = view.getUint16(dataOffset + 6, true) & 0x3fff
      height = view.getUint16(dataOffset + 8, true) & 0x3fff
    } else if (matchesAscii(bytes, offset, "VP8L") && !width) {
      if (chunkSize < 5 || bytes[dataOffset] !== 0x2f) invalidSourceImage()
      const dimensions = view.getUint32(dataOffset + 1, true)
      width = (dimensions & 0x3fff) + 1
      height = ((dimensions >>> 14) & 0x3fff) + 1
    } else if (
      matchesAscii(bytes, offset, "ANIM") ||
      matchesAscii(bytes, offset, "ANMF")
    ) {
      animated = true
    }
    offset = chunkEnd + (chunkSize % 2)
  }
  if (!width || !height) invalidSourceImage()
  return { width, height, animated }
}

export function inspectProductImageBytes(
  bytes: Uint8Array,
  mimeType: string
): ProductImageSourceMetadata {
  const normalizedType = normalizedMimeType(mimeType)
  if (normalizedType === "image/png") return inspectPng(bytes)
  if (normalizedType === "image/jpeg") return inspectJpeg(bytes)
  if (normalizedType === "image/webp") return inspectWebp(bytes)
  invalidSourceImage()
}

export interface ProductImageUploadRequest {
  scopeId: string
  itemId: string
  file: File
  target: Extract<ProductImageUploadTarget, { kind: "configured" | "fallback" }>
  signal?: AbortSignal
  onPhase?: (phase: ProductImageUploadPhase) => void
  onPrepared?: (prepared: PreparedProductImage) => void
}

export interface ProductImageUploadController {
  target: ProductImageUploadTarget
  isBusy: boolean
  getFallbackClaimState: (scopeId: string) => ProductImageFallbackClaimState
  releaseFallbackClaim: (scopeId: string, itemId: string) => boolean
  clearFallbackClaim: (scopeId: string) => void
  prepareFallbackClaimMove: (fromScopeId: string, toScopeId: string) => boolean
  commitFallbackClaimMove: (fromScopeId: string, toScopeId: string) => void
  cancelFallbackClaimMove: (fromScopeId: string, toScopeId: string) => void
  uploadFile: (request: ProductImageUploadRequest) => Promise<string>
}

export type ProductImageFallbackClaimState =
  "available" | "retry_same_hash" | "consumed"
