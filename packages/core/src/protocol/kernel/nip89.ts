import { EVENT_KINDS } from "./kinds"

// NIP-89: the application handler event an app publishes about itself, and
// the "client" tag it stamps on the events it writes. Every function takes
// the app's identity as an argument; nothing here knows which app is running.

export type ConduitAppId = "market" | "merchant"

/** An app's NIP-89 identity. */
export interface ConduitNip89AppDefinition {
  id: ConduitAppId
  name: string
  about: string
  dTag: string
  pubkey: string | null
  relayHint: string
  supportedKinds: number[]
  web: Array<{ url: string; entity?: string }>
}

export interface NIP89ClientTagParts {
  name: string
  address: string
  relayHint: string
}

type NostrTag = string[]

function makeWebTag(url: string, entity?: string): string[] {
  return entity ? ["web", url, entity] : ["web", url]
}

/** The address of the app's handler event, or null when it has no pubkey. */
export function getNip89HandlerAddress(
  app: ConduitNip89AppDefinition
): string | null {
  if (!app.pubkey) return null
  return `${EVENT_KINDS.APPLICATION_HANDLER}:${app.pubkey}:${app.dTag}`
}

export function buildNip89ClientTag(parts: NIP89ClientTagParts): string[] {
  return ["client", parts.name, parts.address, parts.relayHint]
}

/** The app's client tag, or null when it has no handler address. */
export function buildNip89ClientTagForApp(
  app: ConduitNip89AppDefinition
): string[] | null {
  const address = getNip89HandlerAddress(app)
  if (!address) return null
  return buildNip89ClientTag({
    name: app.name,
    address,
    relayHint: app.relayHint,
  })
}

function isClientTagForApp(
  tag: NostrTag,
  app: ConduitNip89AppDefinition
): boolean {
  if (tag[0] !== "client") return false
  return tag[1] === app.name || tag[2]?.endsWith(`:${app.dTag}`) === true
}

/**
 * `tags` without any client tag of this app, followed by the app's current
 * client tag when it has one.
 */
export function appendNip89ClientTag(
  tags: NostrTag[] | undefined,
  app: ConduitNip89AppDefinition
): NostrTag[] {
  const nextTags = Array.from(tags ?? []).filter(
    (tag) => !isClientTagForApp(tag, app)
  )
  const clientTag = buildNip89ClientTagForApp(app)
  if (!clientTag) return nextTags
  nextTags.push(clientTag)
  return nextTags
}

export function buildNip89HandlerEventContent(
  app: ConduitNip89AppDefinition
): string {
  return JSON.stringify({
    name: app.name,
    about: app.about,
  })
}

export function buildNip89HandlerEventTags(
  app: ConduitNip89AppDefinition
): string[][] {
  const tags: string[][] = [
    ["d", app.dTag],
    ...app.supportedKinds.map((kind) => ["k", String(kind)]),
    ...app.web.map((entry) => makeWebTag(entry.url, entry.entity)),
  ]
  return tags
}
