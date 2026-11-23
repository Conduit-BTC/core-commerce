import { encodeBlossomAuthorizationHeader } from "./blossom-auth"
import type { EventTemplate } from "nostr-tools"
import {
  computeBlobSha256,
  createUploadAuth,
  getHashFromURL,
  type BlobDescriptor,
} from "nostr-tools/nipb7"
import { normalizePublicHttpsUrl } from "../../protocol/network"
import { loadMediaServerDraft } from "../../engine/account/media-server-preferences"
import {
  normalizeBlossomServerRoot,
  type MediaServerDraftRecord,
} from "../../protocol/identity/media-server-list"
import {
  NostrSignerError,
  type NostrEventSigner,
  type SignedNostrEvent,
} from "../../engine/ports/nostr-event-signer"
import {
  PRODUCT_IMAGE_UPLOAD_AUTH_TTL_SECONDS,
  PRODUCT_IMAGE_SIGNER_TIMEOUT_MS,
  PRODUCT_IMAGE_UPLOAD_CAPABILITY_TIMEOUT_MS,
  PRODUCT_IMAGE_UPLOAD_TIMEOUT_MS,
  PRODUCT_IMAGE_VERIFY_TIMEOUT_MS,
  MAX_PRODUCT_IMAGE_INPUT_BYTES,
  MAX_PRODUCT_IMAGE_OUTPUT_BYTES,
  type ProductImageUploadTarget,
  type ProductImageUploadPhase,
  type ProductImageUploadFailureCode,
  type ProductImageUploadOutcome,
  ProductImageUploadError,
  type PreparedProductImage,
  type ProductImageSourceMetadata,
  uploadError,
  normalizedMimeType,
  getProductImageUploadErrorMessage,
  getPreparedProductImageDimensions,
  invalidSourceImage,
  inspectProductImageBytes,
} from "../../protocol/catalog/product-image-plan"

const SUPPORTED_PRODUCT_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
])
const HEX_SHA256 = /^[0-9a-f]{64}$/
const MAX_DESCRIPTOR_BYTES = 64 * 1024

export interface PrepareProductImageDependencies {
  signal?: AbortSignal
  inspectMetadata?: (
    file: File,
    mimeType: string
  ) => Promise<ProductImageSourceMetadata>
  decodeAndEncode?: (
    file: File,
    mimeType: string,
    sourceMetadata: ProductImageSourceMetadata
  ) => Promise<{ blob: Blob; width: number; height: number }>
}

export interface UploadPreparedProductImageDependencies {
  fetch?: typeof fetch
  now?: () => number
  signerTimeoutMs?: number
  capabilityTimeoutMs?: number
  uploadTimeoutMs?: number
  verifyTimeoutMs?: number
}

export interface UploadPreparedProductImageInput {
  prepared: PreparedProductImage
  target: Extract<ProductImageUploadTarget, { kind: "configured" | "fallback" }>
  expectedPubkey: string
  signer: NostrEventSigner
  shouldContinue?: () => boolean
  signal?: AbortSignal
  onPhase?: (phase: Exclude<ProductImageUploadPhase, "preparing">) => void
  dependencies?: UploadPreparedProductImageDependencies
}

export function readLocalProductImageServerDraft(
  owner: string
): MediaServerDraftRecord | null {
  return loadMediaServerDraft(owner)
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob || normalizedMimeType(blob.type) !== mimeType) {
          reject(
            uploadError(
              "encode_failed",
              getProductImageUploadErrorMessage("encode_failed")
            )
          )
          return
        }
        resolve(blob)
      },
      mimeType,
      mimeType === "image/png" ? undefined : 0.88
    )
  })
}

async function inspectProductImageFile(
  file: File,
  mimeType: string
): Promise<ProductImageSourceMetadata> {
  return inspectProductImageBytes(
    new Uint8Array(await file.arrayBuffer()),
    mimeType
  )
}

async function decodeWithImageElement(file: File): Promise<{
  source: CanvasImageSource
  width: number
  height: number
  cleanup: () => void
}> {
  if (typeof document === "undefined") {
    throw uploadError(
      "decode_failed",
      getProductImageUploadErrorMessage("decode_failed")
    )
  }
  const objectUrl = URL.createObjectURL(file)
  const image = document.createElement("img")
  image.decoding = "async"
  image.src = objectUrl
  try {
    await image.decode()
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    }
  } catch {
    URL.revokeObjectURL(objectUrl)
    throw uploadError(
      "decode_failed",
      getProductImageUploadErrorMessage("decode_failed")
    )
  }
}

async function decodeAndEncodeProductImage(
  file: File,
  mimeType: string,
  sourceMetadata: ProductImageSourceMetadata
): Promise<{ blob: Blob; width: number; height: number }> {
  if (typeof document === "undefined") {
    throw uploadError(
      "decode_failed",
      getProductImageUploadErrorMessage("decode_failed")
    )
  }
  let source: CanvasImageSource
  let sourceWidth: number
  let sourceHeight: number
  let cleanup: () => void
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      })
      source = bitmap
      sourceWidth = bitmap.width
      sourceHeight = bitmap.height
      const matchesHeader =
        (bitmap.width === sourceMetadata.width &&
          bitmap.height === sourceMetadata.height) ||
        (bitmap.width === sourceMetadata.height &&
          bitmap.height === sourceMetadata.width)
      if (!matchesHeader) {
        bitmap.close()
        invalidSourceImage()
      }
      cleanup = () => bitmap.close()
    } catch {
      const decoded = await decodeWithImageElement(file)
      source = decoded.source
      sourceWidth = decoded.width
      sourceHeight = decoded.height
      cleanup = decoded.cleanup
    }
  } else {
    const decoded = await decodeWithImageElement(file)
    source = decoded.source
    sourceWidth = decoded.width
    sourceHeight = decoded.height
    cleanup = decoded.cleanup
  }

  try {
    const matchesHeader =
      (sourceWidth === sourceMetadata.width &&
        sourceHeight === sourceMetadata.height) ||
      (sourceWidth === sourceMetadata.height &&
        sourceHeight === sourceMetadata.width)
    if (!matchesHeader) invalidSourceImage()
    const output = getPreparedProductImageDimensions({
      width: sourceWidth,
      height: sourceHeight,
    })
    const canvas = document.createElement("canvas")
    canvas.width = output.width
    canvas.height = output.height
    const context = canvas.getContext("2d", {
      alpha: mimeType !== "image/jpeg",
    })
    if (!context) {
      throw uploadError(
        "encode_failed",
        getProductImageUploadErrorMessage("encode_failed")
      )
    }
    context.drawImage(source, 0, 0, output.width, output.height)
    return {
      blob: await canvasToBlob(canvas, mimeType),
      width: output.width,
      height: output.height,
    }
  } finally {
    cleanup()
  }
}

export async function prepareProductImageFile(
  file: File,
  dependencies: PrepareProductImageDependencies = {}
): Promise<PreparedProductImage> {
  if (dependencies.signal?.aborted) throw abortError(dependencies.signal)
  const waitForPreparation = <T>(promise: Promise<T>): Promise<T> =>
    dependencies.signal
      ? awaitWithSignal(promise, dependencies.signal, () =>
          abortError(dependencies.signal)
        )
      : promise
  const mimeType = normalizedMimeType(file.type)
  if (!SUPPORTED_PRODUCT_IMAGE_TYPES.has(mimeType)) {
    throw uploadError(
      "unsupported_type",
      getProductImageUploadErrorMessage("unsupported_type")
    )
  }
  if (file.size <= 0 || file.size > MAX_PRODUCT_IMAGE_INPUT_BYTES) {
    throw uploadError(
      "input_too_large",
      getProductImageUploadErrorMessage("input_too_large")
    )
  }

  let sourceMetadata: ProductImageSourceMetadata
  try {
    sourceMetadata = await waitForPreparation(
      (dependencies.inspectMetadata ?? inspectProductImageFile)(file, mimeType)
    )
  } catch (error) {
    if (error instanceof ProductImageUploadError) throw error
    throw uploadError(
      "decode_failed",
      getProductImageUploadErrorMessage("decode_failed")
    )
  }
  if (dependencies.signal?.aborted) throw abortError(dependencies.signal)
  if (sourceMetadata.animated) {
    throw uploadError(
      "unsupported_type",
      getProductImageUploadErrorMessage("unsupported_type")
    )
  }
  getPreparedProductImageDimensions(sourceMetadata)
  let encoded: { blob: Blob; width: number; height: number }
  try {
    encoded = await waitForPreparation(
      (dependencies.decodeAndEncode ?? decodeAndEncodeProductImage)(
        file,
        mimeType,
        sourceMetadata
      )
    )
  } catch (error) {
    if (error instanceof ProductImageUploadError) throw error
    throw uploadError(
      "encode_failed",
      getProductImageUploadErrorMessage("encode_failed")
    )
  }
  if (dependencies.signal?.aborted) throw abortError(dependencies.signal)
  const { blob, width, height } = encoded
  getPreparedProductImageDimensions({ width, height })
  if (
    blob.size <= 0 ||
    blob.size > MAX_PRODUCT_IMAGE_OUTPUT_BYTES ||
    normalizedMimeType(blob.type) !== mimeType
  ) {
    throw uploadError(
      blob.size > MAX_PRODUCT_IMAGE_OUTPUT_BYTES
        ? "output_too_large"
        : "encode_failed",
      getProductImageUploadErrorMessage(
        blob.size > MAX_PRODUCT_IMAGE_OUTPUT_BYTES
          ? "output_too_large"
          : "encode_failed"
      )
    )
  }
  const sha256 = (
    await waitForPreparation(computeBlobSha256(blob))
  ).toLowerCase()
  return {
    blob,
    sha256,
    size: blob.size,
    mimeType,
  }
}

function abortError(
  signal: AbortSignal | undefined,
  outcome: ProductImageUploadOutcome = "not_attempted"
): ProductImageUploadError {
  return uploadError(
    signal?.reason === "timeout" ? "upload_timeout" : "cancelled",
    getProductImageUploadErrorMessage(
      signal?.reason === "timeout" ? "upload_timeout" : "cancelled"
    ),
    outcome
  )
}

function createBoundedSignal(
  parent: AbortSignal | undefined,
  timeoutMs: number,
  timeoutReason: "timeout" | "signer_timeout" = "timeout"
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController()
  const abortFromParent = (): void => controller.abort(parent?.reason)
  if (parent?.aborted) abortFromParent()
  else parent?.addEventListener("abort", abortFromParent, { once: true })
  const timeout = setTimeout(() => controller.abort(timeoutReason), timeoutMs)
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timeout)
      parent?.removeEventListener("abort", abortFromParent)
    },
  }
}

async function detectLegacyAuthorizationHeader(input: {
  authorization: SignedNostrEvent
  serverUrl: string
  sha256: string
  mimeType: string
  size: number
  expectedPubkey: string
  shouldContinue?: () => boolean
  signal?: AbortSignal
  fetch: typeof fetch
  timeoutMs: number
}): Promise<string | undefined> {
  const canonical = encodeBlossomAuthorizationHeader(input.authorization)
  const fetchImpl = input.fetch
  const capabilitySignal = createBoundedSignal(input.signal, input.timeoutMs)
  const probe = async (authorization: string): Promise<Response> =>
    fetchImpl(`${input.serverUrl}/upload`, {
      method: "HEAD",
      headers: {
        Authorization: authorization,
        "X-SHA-256": input.sha256,
        "X-Content-Type": input.mimeType,
        "X-Content-Length": String(input.size),
      },
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: capabilitySignal.signal,
    })
  try {
    let canonicalRejected = false
    try {
      assertLiveAuthority(input.expectedPubkey, input.shouldContinue)
      const canonicalResponse = await probe(canonical)
      canonicalRejected =
        canonicalResponse.status === 400 || canonicalResponse.status === 401
    } catch (error) {
      if (error instanceof ProductImageUploadError) throw error
      if (input.signal?.aborted) throw abortError(input.signal)
      if (capabilitySignal.signal.aborted) return undefined
      canonicalRejected = error instanceof TypeError
    }

    if (!canonicalRejected) return undefined

    try {
      assertLiveAuthority(input.expectedPubkey, input.shouldContinue)
      const legacy = encodeBlossomAuthorizationHeader(
        input.authorization,
        "legacy"
      )
      const legacyResponse = await probe(legacy)
      return legacyResponse.status === 200 ? legacy : undefined
    } catch (error) {
      if (error instanceof ProductImageUploadError) throw error
      if (input.signal?.aborted) throw abortError(input.signal)
      return undefined
    }
  } finally {
    capabilitySignal.cleanup()
  }
}

function awaitWithSignal<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  onAbort: () => ProductImageUploadError
): Promise<T> {
  if (signal.aborted) return Promise.reject(onAbort())
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(onAbort())
    signal.addEventListener("abort", abort, { once: true })
    void promise.then(
      (value) => {
        signal.removeEventListener("abort", abort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort)
        reject(error)
      }
    )
  })
}

function signerAbortError(signal: AbortSignal): ProductImageUploadError {
  const code: ProductImageUploadFailureCode =
    signal.reason === "signer_timeout" ? "signer_timeout" : "cancelled"
  return uploadError(code, getProductImageUploadErrorMessage(code))
}

function classifySignerFailure(error: unknown): ProductImageUploadError {
  if (error instanceof ProductImageUploadError) return error
  if (error instanceof NostrSignerError) {
    const code: ProductImageUploadFailureCode =
      error.code === "authorization_denied"
        ? "signer_rejected"
        : error.code === "timeout"
          ? "signer_timeout"
          : error.code === "authority_changed"
            ? "authority_changed"
            : "signer_unavailable"
    return uploadError(code, getProductImageUploadErrorMessage(code))
  }
  return uploadError(
    "signer_unavailable",
    getProductImageUploadErrorMessage("signer_unavailable")
  )
}

const DEFINITIVE_BUD_UPLOAD_REJECTION_STATUSES = new Set([
  400, 401, 402, 403, 409, 411, 413, 415, 429,
])

function classifyUploadResponse(status: number): ProductImageUploadError {
  const code: ProductImageUploadFailureCode =
    status === 401
      ? "auth_invalid"
      : status === 402
        ? "payment_required"
        : status === 403
          ? "policy_rejected"
          : status === 409
            ? "integrity_failed"
            : status === 413
              ? "size_rejected"
              : status === 415
                ? "type_rejected"
                : status === 429
                  ? "rate_limited"
                  : "upload_failed"
  return uploadError(
    code,
    getProductImageUploadErrorMessage(code),
    DEFINITIVE_BUD_UPLOAD_REJECTION_STATUSES.has(status)
      ? "definitive_rejection"
      : "ambiguous"
  )
}

function parseDescriptor(
  value: unknown,
  prepared: PreparedProductImage
): BlobDescriptor {
  if (!value || typeof value !== "object") {
    throw uploadError(
      "descriptor_invalid",
      getProductImageUploadErrorMessage("descriptor_invalid")
    )
  }
  const descriptor = value as Partial<BlobDescriptor>
  const url = normalizePublicHttpsUrl(descriptor.url)
  const sha256 = descriptor.sha256?.trim().toLowerCase() ?? ""
  const mimeType = normalizedMimeType(descriptor.type)
  if (
    !url ||
    !HEX_SHA256.test(sha256) ||
    sha256 !== prepared.sha256 ||
    getHashFromURL(url)?.toLowerCase() !== prepared.sha256 ||
    descriptor.size !== prepared.size ||
    mimeType !== prepared.mimeType ||
    !Number.isSafeInteger(descriptor.uploaded) ||
    (descriptor.uploaded ?? 0) <= 0
  ) {
    throw uploadError(
      "descriptor_invalid",
      getProductImageUploadErrorMessage("descriptor_invalid")
    )
  }
  const uploaded = descriptor.uploaded
  if (typeof uploaded !== "number") {
    throw uploadError(
      "descriptor_invalid",
      getProductImageUploadErrorMessage("descriptor_invalid")
    )
  }
  return {
    url,
    sha256,
    size: descriptor.size,
    type: mimeType,
    uploaded,
  }
}

function assertLiveAuthority(
  expectedPubkey: string,
  shouldContinue: (() => boolean) | undefined,
  outcome: ProductImageUploadOutcome = "not_attempted"
): void {
  if (!HEX_SHA256.test(expectedPubkey) || shouldContinue?.() === false) {
    throw uploadError(
      "authority_changed",
      getProductImageUploadErrorMessage("authority_changed"),
      outcome
    )
  }
}

async function readResponseBytesBounded(
  response: Response,
  maxBytes: number,
  failureCode: "descriptor_invalid" | "integrity_failed"
): Promise<Uint8Array> {
  if (!response.body) {
    throw uploadError(
      failureCode,
      getProductImageUploadErrorMessage(failureCode)
    )
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        throw uploadError(
          failureCode,
          getProductImageUploadErrorMessage(failureCode)
        )
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const result = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

export async function uploadPreparedProductImage(
  input: UploadPreparedProductImageInput
): Promise<string> {
  const fetchImpl = input.dependencies?.fetch ?? fetch
  const now = input.dependencies?.now ?? (() => Math.floor(Date.now() / 1_000))
  const expectedPubkey = input.expectedPubkey.trim().toLowerCase()
  const serverUrl = normalizeBlossomServerRoot(input.target.serverUrl)
  if (!serverUrl || serverUrl !== input.target.serverUrl) {
    throw uploadError(
      "target_unavailable",
      getProductImageUploadErrorMessage("target_unavailable")
    )
  }
  if (
    !HEX_SHA256.test(input.prepared.sha256) ||
    input.prepared.size !== input.prepared.blob.size ||
    normalizedMimeType(input.prepared.blob.type) !== input.prepared.mimeType ||
    input.prepared.size > MAX_PRODUCT_IMAGE_OUTPUT_BYTES
  ) {
    throw uploadError(
      "integrity_failed",
      getProductImageUploadErrorMessage("integrity_failed")
    )
  }
  if (input.signal?.aborted) throw abortError(input.signal)
  assertLiveAuthority(expectedPubkey, input.shouldContinue)

  input.onPhase?.("awaiting_signature")
  const signerSignal = createBoundedSignal(
    input.signal,
    input.dependencies?.signerTimeoutMs ?? PRODUCT_IMAGE_SIGNER_TIMEOUT_MS,
    "signer_timeout"
  )
  let authorization: SignedNostrEvent
  try {
    authorization = await awaitWithSignal(
      createUploadAuth(
        async (draft: EventTemplate) => {
          assertLiveAuthority(expectedPubkey, input.shouldContinue)
          const signed = await input.signer.signEvent({
            ...draft,
            pubkey: expectedPubkey,
            tags: draft.tags.map((tag) => [...tag]),
          })
          assertLiveAuthority(expectedPubkey, input.shouldContinue)
          return { ...signed, tags: signed.tags.map((tag) => [...tag]) }
        },
        input.prepared.sha256,
        {
          servers: serverUrl,
          expiration: now() + PRODUCT_IMAGE_UPLOAD_AUTH_TTL_SECONDS,
          message: "Authorize one prepared product image upload",
        }
      ),
      signerSignal.signal,
      () => signerAbortError(signerSignal.signal)
    )
  } catch (error) {
    if (signerSignal.signal.aborted) {
      throw signerAbortError(signerSignal.signal)
    }
    throw classifySignerFailure(error)
  } finally {
    signerSignal.cleanup()
  }

  const hostname = new URL(serverUrl).hostname.toLowerCase()
  const requiredTags = new Map(
    authorization.tags.map((tag) => [tag[0], tag[1]])
  )
  const expiration = Number(requiredTags.get("expiration"))
  if (
    authorization.kind !== 24242 ||
    authorization.pubkey !== expectedPubkey ||
    requiredTags.get("t") !== "upload" ||
    requiredTags.get("x") !== input.prepared.sha256 ||
    requiredTags.get("server") !== hostname ||
    !Number.isSafeInteger(expiration) ||
    expiration <= now() ||
    expiration > now() + PRODUCT_IMAGE_UPLOAD_AUTH_TTL_SECONDS
  ) {
    throw uploadError(
      "auth_invalid",
      getProductImageUploadErrorMessage("auth_invalid")
    )
  }

  assertLiveAuthority(expectedPubkey, input.shouldContinue)
  input.onPhase?.("uploading")
  const uploadSignal = createBoundedSignal(
    input.signal,
    input.dependencies?.uploadTimeoutMs ?? PRODUCT_IMAGE_UPLOAD_TIMEOUT_MS
  )
  let descriptorText: string
  let uploadAccepted = false
  try {
    const put = async (authorizationHeader: string): Promise<Response> => {
      assertLiveAuthority(expectedPubkey, input.shouldContinue)
      return fetchImpl(`${serverUrl}/upload`, {
        method: "PUT",
        headers: {
          Authorization: authorizationHeader,
          "Content-Type": input.prepared.mimeType,
          "X-SHA-256": input.prepared.sha256,
        },
        body: input.prepared.blob,
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        signal: uploadSignal.signal,
      })
    }
    let uploadResponse: Response | undefined
    let canonicalFailure: unknown
    try {
      uploadResponse = await put(
        encodeBlossomAuthorizationHeader(authorization)
      )
    } catch (error) {
      canonicalFailure = error
    }
    const mayRequireLegacy =
      input.target.kind === "configured" &&
      (uploadResponse?.status === 400 ||
        uploadResponse?.status === 401 ||
        (canonicalFailure instanceof TypeError && !uploadSignal.signal.aborted))
    if (mayRequireLegacy) {
      const legacyAuthorization = await detectLegacyAuthorizationHeader({
        authorization,
        serverUrl,
        sha256: input.prepared.sha256,
        mimeType: input.prepared.mimeType,
        size: input.prepared.size,
        expectedPubkey,
        shouldContinue: input.shouldContinue,
        signal: uploadSignal.signal,
        fetch: fetchImpl,
        timeoutMs:
          input.dependencies?.capabilityTimeoutMs ??
          PRODUCT_IMAGE_UPLOAD_CAPABILITY_TIMEOUT_MS,
      })
      if (legacyAuthorization) {
        uploadResponse = await put(legacyAuthorization)
        canonicalFailure = undefined
      }
    }
    if (!uploadResponse) throw canonicalFailure
    if (uploadResponse.status !== 200 && uploadResponse.status !== 201) {
      throw classifyUploadResponse(uploadResponse.status)
    }
    uploadAccepted = true
    const descriptorBytes = await readResponseBytesBounded(
      uploadResponse,
      MAX_DESCRIPTOR_BYTES,
      "descriptor_invalid"
    )
    descriptorText = new TextDecoder().decode(descriptorBytes)
  } catch (error) {
    if (error instanceof ProductImageUploadError) {
      throw uploadAccepted
        ? uploadError(error.code, error.message, "accepted_unverified")
        : error
    }
    if (uploadSignal.signal.aborted) {
      throw abortError(
        uploadSignal.signal,
        uploadAccepted ? "accepted_unverified" : "ambiguous"
      )
    }
    throw uploadError(
      "upload_failed",
      getProductImageUploadErrorMessage("upload_failed"),
      uploadAccepted ? "accepted_unverified" : "ambiguous"
    )
  } finally {
    uploadSignal.cleanup()
  }
  let descriptorValue: unknown
  try {
    descriptorValue = JSON.parse(descriptorText)
  } catch {
    throw uploadError(
      "descriptor_invalid",
      getProductImageUploadErrorMessage("descriptor_invalid"),
      "accepted_unverified"
    )
  }
  let descriptor: BlobDescriptor
  try {
    descriptor = parseDescriptor(descriptorValue, input.prepared)
  } catch (error) {
    if (error instanceof ProductImageUploadError) {
      throw uploadError(error.code, error.message, "accepted_unverified")
    }
    throw error
  }

  assertLiveAuthority(
    expectedPubkey,
    input.shouldContinue,
    "accepted_unverified"
  )
  input.onPhase?.("verifying")
  const verifySignal = createBoundedSignal(
    input.signal,
    input.dependencies?.verifyTimeoutMs ?? PRODUCT_IMAGE_VERIFY_TIMEOUT_MS
  )
  let verifiedBlob: Blob
  try {
    const resourceResponse = await fetchImpl(descriptor.url, {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      signal: verifySignal.signal,
    })
    const finalUrl = normalizePublicHttpsUrl(
      resourceResponse.url || descriptor.url
    )
    if (
      !resourceResponse.ok ||
      !finalUrl ||
      getHashFromURL(finalUrl)?.toLowerCase() !== input.prepared.sha256 ||
      normalizedMimeType(resourceResponse.headers.get("content-type")) !==
        input.prepared.mimeType
    ) {
      throw uploadError(
        "resource_unavailable",
        getProductImageUploadErrorMessage("resource_unavailable")
      )
    }
    const declaredLength = Number(
      resourceResponse.headers.get("content-length")
    )
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > 0 &&
      declaredLength !== input.prepared.size
    ) {
      throw uploadError(
        "integrity_failed",
        getProductImageUploadErrorMessage("integrity_failed")
      )
    }
    const verifiedBytes = await readResponseBytesBounded(
      resourceResponse,
      input.prepared.size,
      "integrity_failed"
    )
    const verifiedBuffer = new ArrayBuffer(verifiedBytes.byteLength)
    new Uint8Array(verifiedBuffer).set(verifiedBytes)
    verifiedBlob = new Blob([verifiedBuffer], { type: input.prepared.mimeType })
  } catch (error) {
    if (error instanceof ProductImageUploadError) {
      throw uploadError(error.code, error.message, "accepted_unverified")
    }
    if (verifySignal.signal.aborted) {
      throw abortError(verifySignal.signal, "accepted_unverified")
    }
    throw uploadError(
      "resource_unavailable",
      getProductImageUploadErrorMessage("resource_unavailable"),
      "accepted_unverified"
    )
  } finally {
    verifySignal.cleanup()
  }
  const verifiedSha256 = (
    input.signal
      ? await awaitWithSignal(
          computeBlobSha256(verifiedBlob),
          input.signal,
          () => abortError(input.signal, "accepted_unverified")
        )
      : await computeBlobSha256(verifiedBlob)
  ).toLowerCase()
  if (
    verifiedBlob.size !== input.prepared.size ||
    normalizedMimeType(verifiedBlob.type) !== input.prepared.mimeType ||
    verifiedSha256 !== input.prepared.sha256
  ) {
    throw uploadError(
      "integrity_failed",
      getProductImageUploadErrorMessage("integrity_failed"),
      "accepted_unverified"
    )
  }
  if (input.signal?.aborted) {
    throw abortError(input.signal, "accepted_unverified")
  }
  assertLiveAuthority(
    expectedPubkey,
    input.shouldContinue,
    "accepted_unverified"
  )
  input.onPhase?.("succeeded")
  return descriptor.url
}
