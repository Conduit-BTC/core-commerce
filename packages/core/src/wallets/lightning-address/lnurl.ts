import {
  encodeLnurl,
  normalizeSafeLnurlPayRequestUrl,
  isValidLud16Address,
  validateZapInvoiceDescriptionBinding,
  ZapInvoiceBindingError,
  type LnurlPayMetadata,
} from "../../protocol/checkout"

// HTTP calls to LNURL-pay endpoints: resolving a Lightning address to its pay
// metadata and asking the endpoint for an invoice. What the responses mean,
// and every check on the invoice that comes back, is in
// protocol/checkout/lightning-invoice.ts.

export type FetchLnurlPayMetadataOptions = {
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

const DEFAULT_LNURL_METADATA_TIMEOUT_MS = 10_000
const MAX_LNURL_METADATA_RESPONSE_BYTES = 64 * 1_024

/** Metadata transport availability; malformed or unsafe data is not retryable. */
export class LnurlMetadataTransportUnavailableError extends Error {
  constructor(readonly reason: "network" | "timeout" | "server") {
    super("LNURL metadata transport is unavailable")
    this.name = "LnurlMetadataTransportUnavailableError"
  }
}

async function readResponseTextWithLimit(
  response: Response,
  maxBytes: number
): Promise<string> {
  if (!response.body || typeof response.body.getReader !== "function") {
    const body = await response.text()
    if (new TextEncoder().encode(body).byteLength > maxBytes) {
      throw new Error("LNURL endpoint response is too large")
    }
    return body
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytesRead = 0
  let body = ""
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    bytesRead += chunk.value.byteLength
    if (bytesRead > maxBytes) {
      await reader.cancel("LNURL endpoint response exceeded the byte limit")
      throw new Error("LNURL endpoint response is too large")
    }
    body += decoder.decode(chunk.value, { stream: true })
  }
  return body + decoder.decode()
}

function parseLnurlPayMetadataResponse(
  data: Record<string, unknown>,
  payRequestUrl: string
): LnurlPayMetadata {
  if (data.tag !== "payRequest") {
    throw new Error(`Not a LNURL-pay endpoint (tag=${String(data.tag)})`)
  }

  const callback =
    typeof data.callback === "string"
      ? normalizeSafeLnurlPayRequestUrl(data.callback)
      : null
  const minSendable = data.minSendable
  const maxSendable = data.maxSendable
  if (!callback) throw new Error("LNURL-pay response has an unsafe callback")
  if (
    !Number.isSafeInteger(minSendable) ||
    !Number.isSafeInteger(maxSendable) ||
    (minSendable as number) <= 0 ||
    (maxSendable as number) < (minSendable as number)
  ) {
    throw new Error("LNURL-pay response has an invalid payment range")
  }

  return {
    payRequestUrl,
    lnurl: encodeLnurl(payRequestUrl),
    callback,
    minSendable: minSendable as number,
    maxSendable: maxSendable as number,
    tag: "payRequest",
    allowsNostr: data.allowsNostr === true,
    nostrPubkey:
      typeof data.nostrPubkey === "string" ? data.nostrPubkey : undefined,
    metadata: typeof data.metadata === "string" ? data.metadata : "[]",
  }
}

export async function fetchLnurlPayMetadataFromUrl(
  payRequestUrl: string,
  options: FetchLnurlPayMetadataOptions = {}
): Promise<LnurlPayMetadata> {
  const safePayRequestUrl = normalizeSafeLnurlPayRequestUrl(payRequestUrl)
  if (!safePayRequestUrl) {
    throw new Error("Unsafe LNURL-pay request URL")
  }
  const timeoutMs =
    Number.isSafeInteger(options.timeoutMs) && (options.timeoutMs ?? 0) > 0
      ? Math.min(options.timeoutMs!, 30_000)
      : DEFAULT_LNURL_METADATA_TIMEOUT_MS

  const signal = AbortSignal.timeout(timeoutMs)
  let data: Record<string, unknown>
  try {
    let res: Response
    try {
      res = await (options.fetchImpl ?? fetch)(safePayRequestUrl, {
        headers: { accept: "application/json" },
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        // Cloudflare's edge fetch accepts manual but can reject error mode.
        // A redirect is still rejected below because a 3xx response is not ok.
        redirect: "manual",
        signal,
      })
    } catch (error) {
      if (signal.aborted && error === signal.reason) {
        throw new LnurlMetadataTransportUnavailableError("timeout")
      }
      if (error instanceof TypeError) {
        throw new LnurlMetadataTransportUnavailableError("network")
      }
      throw error
    }
    if (
      (res.status === 408 ||
        res.status === 429 ||
        (res.status >= 500 && res.status <= 599)) &&
      !res.redirected &&
      (!res.url || res.url === safePayRequestUrl)
    ) {
      throw new LnurlMetadataTransportUnavailableError("server")
    }
    if (!res.ok) {
      throw new Error(`LNURL endpoint returned ${res.status}`)
    }
    if (res.redirected || (res.url && res.url !== safePayRequestUrl))
      throw new Error("LNURL endpoint response is unavailable")
    const contentLength = Number(res.headers?.get("content-length") ?? "0")
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_LNURL_METADATA_RESPONSE_BYTES
    ) {
      throw new Error("LNURL endpoint response is too large")
    }
    let parsed: unknown
    if (typeof res.text === "function") {
      const body = await readResponseTextWithLimit(
        res,
        MAX_LNURL_METADATA_RESPONSE_BYTES
      )
      parsed = JSON.parse(body) as unknown
    } else {
      // Compatibility for narrowly mocked Response objects in existing callers.
      parsed = (await res.json()) as unknown
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("LNURL endpoint returned an invalid response")
    }
    data = parsed as Record<string, unknown>
  } catch (error) {
    if (error instanceof LnurlMetadataTransportUnavailableError) throw error
    if (signal.aborted && error === signal.reason) {
      throw new LnurlMetadataTransportUnavailableError("timeout")
    }
    throw new Error(
      `Failed to reach LNURL endpoint: ${error instanceof Error ? error.message : "network error"}`,
      { cause: error }
    )
  }

  return parseLnurlPayMetadataResponse(data, safePayRequestUrl)
}

/**
 * Resolve an lud16 address (user@domain) to an LNURL pay metadata object.
 *
 * Throws if the address is malformed, the endpoint is unreachable, or the
 * response is not a valid LNURL-pay response.
 */
export async function fetchLnurlPayMetadata(
  lud16: string,
  options: FetchLnurlPayMetadataOptions = {}
): Promise<LnurlPayMetadata> {
  const trimmed = lud16.trim().toLowerCase()
  if (!isValidLud16Address(trimmed)) {
    throw new Error(`Invalid lud16 address: ${lud16}`)
  }
  const atIndex = trimmed.indexOf("@")
  const user = trimmed.slice(0, atIndex)
  const domain = trimmed.slice(atIndex + 1)
  const url = `https://${domain}/.well-known/lnurlp/${user}`

  try {
    return await fetchLnurlPayMetadataFromUrl(url, options)
  } catch (error) {
    if (error instanceof LnurlMetadataTransportUnavailableError) throw error
    throw new Error(
      `Failed to reach LNURL endpoint for ${lud16}: ${error instanceof Error ? error.message : "network error"}`,
      { cause: error }
    )
  }
}

export interface FetchZapInvoiceResult {
  /** BOLT11 invoice returned by the LNURL callback. */
  invoice: string
  /** Optional LUD-21 endpoint; a hint, not recipient or settlement authority. */
  verifyUrl?: string
}

export type FetchLnurlInvoiceOptions = {
  /** Optional zap request event JSON. When omitted, this is a plain LNURL-pay invoice request. */
  zapRequestJson?: string
  /** Optional LNURL value for NIP-57 zap callbacks. */
  lnurl?: string
}

/**
 * Fetch an LNURL-pay invoice by calling the callback.
 *
 * By default this sends a plain LNURL-pay request by adding `amount` to the
 * callback URL while stripping any `nostr` or `lnurl` query params already on
 * the callback. When `options.zapRequestJson` or `options.lnurl` are provided,
 * those NIP-57 params are added explicitly for zap callbacks.
 */
export async function fetchLnurlInvoice(
  lnurlCallback: string,
  amountMsats: number,
  options: FetchLnurlInvoiceOptions = {}
): Promise<FetchZapInvoiceResult> {
  const safeCallback = normalizeSafeLnurlPayRequestUrl(lnurlCallback)
  if (!safeCallback) {
    throw new Error("Unsafe LNURL-pay callback URL")
  }
  const url = new URL(safeCallback)
  url.searchParams.set("amount", String(amountMsats))
  url.searchParams.delete("nostr")
  url.searchParams.delete("lnurl")
  if (options.zapRequestJson)
    url.searchParams.set("nostr", options.zapRequestJson)
  if (options.lnurl) url.searchParams.set("lnurl", options.lnurl)

  let data: Record<string, unknown>
  try {
    const res = await fetch(url.toString(), {
      headers: { accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok || res.redirected || (res.url && res.url !== url.toString()))
      throw new Error("LNURL callback response is unavailable")
    const contentLength = Number(res.headers?.get("content-length") ?? "0")
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_LNURL_METADATA_RESPONSE_BYTES
    ) {
      throw new Error("LNURL callback response is too large")
    }
    if (typeof res.text === "function") {
      const body = await readResponseTextWithLimit(
        res,
        MAX_LNURL_METADATA_RESPONSE_BYTES
      )
      data = JSON.parse(body) as Record<string, unknown>
    } else {
      data = (await res.json()) as Record<string, unknown>
    }
  } catch (e) {
    throw new Error(
      `Failed to fetch LNURL invoice: ${e instanceof Error ? e.message : "network error"}`,
      { cause: e }
    )
  }

  if (data.status === "ERROR") {
    const reason =
      typeof data.reason === "string" ? data.reason : "unknown LNURL error"
    throw new Error(`LNURL error: ${reason}`)
  }

  const invoice = typeof data.pr === "string" ? data.pr : ""
  if (!invoice)
    throw new Error("LNURL callback did not return a BOLT11 invoice")

  return {
    invoice,
    ...(typeof data.verify === "string" ? { verifyUrl: data.verify } : {}),
  }
}

/**
 * Fetch a zap invoice by calling the LNURL-pay callback with a NIP-57 zap
 * request event attached.
 *
 * The caller must sign the kind-9734 zap request before calling this function.
 * Pass the signed event as a JSON string in `zapRequestJson`.
 *
 * @param lnurlCallback - The callback URL from the merchant's LNURL-pay metadata.
 * @param amountMsats   - Amount to request in millisatoshis.
 * @param zapRequestJson - Signed kind-9734 event (serialised JSON).
 * @returns The BOLT11 invoice string.
 */
export async function fetchZapInvoice(
  lnurlCallback: string,
  amountMsats: number,
  zapRequestJson: string,
  lnurl?: string
): Promise<FetchZapInvoiceResult> {
  try {
    const result = await fetchLnurlInvoice(lnurlCallback, amountMsats, {
      zapRequestJson,
      lnurl,
    })
    const binding = validateZapInvoiceDescriptionBinding({
      invoice: result.invoice,
      zapRequestJson,
    })
    if (!binding.ok) {
      throw new ZapInvoiceBindingError(binding.code, binding.reason)
    }
    return result
  } catch (e) {
    if (e instanceof ZapInvoiceBindingError) throw e
    throw new Error(
      `Failed to fetch zap invoice: ${e instanceof Error ? e.message : "network error"}`,
      { cause: e }
    )
  }
}
