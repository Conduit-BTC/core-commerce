import { parse } from "tldts"

/** Domain-only input. URL extraction is deliberately disabled at the PSL boundary. */
export function normalizeCheckoutSourceDomain(value: unknown): string | null {
  const hostname = sourceHostname(value)
  return hostname ? registrableDomain(hostname, true) : null
}

/**
 * A source domain read back (a referral saved earlier, or a claimed source):
 * a subdomain reads as its registrable domain ("shop.example.com" as
 * "example.com"). A domain the public suffix list has since made a suffix
 * itself reads as it was saved: `tldts` 7.6 lists "softr.app", which the
 * older build saved as the registrable domain of "store.softr.app". A new
 * link cannot claim such a suffix (`normalizeCheckoutSourceDomain`).
 */
export function readCheckoutSourceDomain(value: unknown): string | null {
  const hostname = sourceHostname(value)
  if (!hostname) return null
  return (
    registrableDomain(hostname, true) ??
    (registrableDomain(hostname, false) === hostname ? hostname : null)
  )
}

function sourceHostname(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 512) return null
  const input = value.trim()
  // eslint-disable-next-line no-useless-escape -- existing code; core was not linted before the restructure
  if (!input || /[\s:/?#@\\%\[\]]/u.test(input)) return null
  let hostname: string
  try {
    // WHATWG URL supplies browser/Worker-consistent IDNA conversion, only after
    // rejecting URL syntax. The resulting hostname is validated again below.
    hostname = new URL(`https://${input}`).hostname
      .toLowerCase()
      .replace(/\.$/, "")
  } catch {
    return null
  }
  if (
    hostname.length > 253 ||
    hostname
      .split(".")
      .some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    return null
  if (
    /(^|\.)(?:localhost|local|test|invalid|internal|lan|home|onion|alt|arpa|example)$/.test(
      hostname
    )
  )
    return null
  return hostname
}

function registrableDomain(
  hostname: string,
  allowPrivateDomains: boolean
): string | null {
  const result = parse(hostname, {
    extractHostname: false,
    validateHostname: true,
    allowPrivateDomains,
    detectIp: true,
  })
  if (result.isIp || (!result.isIcann && !result.isPrivate) || !result.domain)
    return null
  return result.domain
}

/** Only the hostname escapes this function; the referrer URL is never retained. */
export function checkoutSourceFromReferrer(value: string): string | null {
  if (!value || value.length > 8192) return null
  try {
    const url = new URL(value)
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return null
    return normalizeCheckoutSourceDomain(url.hostname)
  } catch {
    return null
  }
}
