import { tryNormalizeRelayUrl } from "./relay-url"

// The NIP-65 relay list (kind 10002) as tags.

export interface RelayPreference {
  url: string
  readEnabled: boolean
  writeEnabled: boolean
}

export interface Nip65RelayUrls {
  readRelayUrls?: readonly string[]
  writeRelayUrls?: readonly string[]
  bothRelayUrls?: readonly string[]
}

export function parseNip65RelayTags(
  tags: readonly (readonly string[])[]
): RelayPreference[] {
  const byUrl = new Map<string, RelayPreference>()

  for (const tag of tags) {
    if (tag[0] !== "r" || !tag[1]) continue

    const result = tryNormalizeRelayUrl(tag[1])
    if (!result.ok) continue

    const marker = tag[2]?.toLowerCase()
    const readEnabled = marker !== "write"
    const writeEnabled = marker !== "read"
    const existing = byUrl.get(result.url)

    byUrl.set(result.url, {
      url: result.url,
      readEnabled: existing?.readEnabled || readEnabled,
      writeEnabled: existing?.writeEnabled || writeEnabled,
    })
  }

  return Array.from(byUrl.values())
}

export function serializeNip65RelayTags(
  relays: readonly RelayPreference[]
): string[][] {
  const tags: string[][] = []
  const seen = new Set<string>()

  for (const relay of relays) {
    const result = tryNormalizeRelayUrl(relay.url)
    if (!result.ok || seen.has(result.url)) continue
    seen.add(result.url)

    if (!relay.readEnabled && !relay.writeEnabled) continue
    if (relay.readEnabled && relay.writeEnabled) {
      tags.push(["r", result.url])
    } else if (relay.readEnabled) {
      tags.push(["r", result.url, "read"])
    } else {
      tags.push(["r", result.url, "write"])
    }
  }

  return tags
}

export function countActiveNip65RelayTags(
  relays: readonly RelayPreference[]
): number {
  return serializeNip65RelayTags(relays).length
}

export function countActiveNip65RelayTagsFromTags(
  tags: readonly (readonly string[])[]
): number {
  return parseNip65RelayTags(tags).filter(
    (preference) => preference.readEnabled || preference.writeEnabled
  ).length
}

export function countWriteNip65Relays(
  relays: readonly RelayPreference[]
): number {
  return serializeNip65RelayTags(relays).filter((tag) => tag[2] !== "read")
    .length
}

export function countWriteNip65RelayTags(
  tags: readonly (readonly string[])[]
): number {
  return parseNip65RelayTags(tags).filter(
    (preference) => preference.writeEnabled
  ).length
}

export function assertSafeNip65RelayList(
  relays: readonly RelayPreference[]
): void {
  const writeRelayCount = countWriteNip65Relays(relays)
  if (writeRelayCount < 1) {
    throw new Error(
      "Refusing to publish a NIP-65 relay list without a Publish relay. Enable Publish on at least one relay before publishing."
    )
  }
}

export function assertSafeNip65RelayTags(
  tags: readonly (readonly string[])[]
): void {
  const writeRelayCount = countWriteNip65RelayTags(tags)
  if (writeRelayCount < 1) {
    throw new Error(
      "Refusing to publish a NIP-65 relay list without a Publish relay. Enable Publish on at least one relay before publishing."
    )
  }
}

export function mergeNip65RelayUrls(list: Nip65RelayUrls): RelayPreference[] {
  return parseNip65RelayTags([
    ...(list.readRelayUrls ?? []).map((url) => ["r", url, "read"]),
    ...(list.writeRelayUrls ?? []).map((url) => ["r", url, "write"]),
    ...(list.bothRelayUrls ?? []).map((url) => ["r", url]),
  ])
}
