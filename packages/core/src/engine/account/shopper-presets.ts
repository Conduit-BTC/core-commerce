import type { Filter } from "nostr-tools"
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js"
import type {
  AccountSigner,
  UnsignedNostrEvent,
} from "../ports/nostr-event-signer"
import { getAccountSigner } from "./session-signer"
import { config } from "../../config"
import { configuredRelayTargets } from "./account-network-local-state"
import type { AccountNetworkLocalStateRepository } from "../ports/account-network-local-state-repository"
import { EVENT_KINDS } from "../../protocol/kernel"
import {
  fetchSignedEventsFanoutDetailed,
  getEventSourceRelayUrls,
} from "../../platform-web/relay/relay-reader"
import { appendConduitClientTag } from "../runtime/nip89-app-identity"
import type { ConduitAppId } from "../../protocol/kernel"
import { readDurableAccountRelaySettingsPlanningSnapshot } from "./network-preferences"
import { NostrSignerError } from "../ports/nostr-event-signer"
import { getRelayLists } from "../runtime/relay-list"
import { planRelayReads } from "../runtime/relay-planner"
import { planPublicEventReadbackTargets } from "../../protocol/network/relay-plan"
import {
  mergeRelayTargets,
  relayTargetsFromUrls,
  type RelayTarget,
} from "../../protocol/network/relay-authority"
import {
  publishWithPlanner,
  type PublishWithPlannerResult,
} from "../runtime/relay-publish"
import {
  getCommerceWriteRelayUrls,
  normalizeOwnerSelectedRelayUrls,
  normalizeSecureOrIsolatedE2eRelayUrls,
} from "../runtime/relay-settings"
import { normalizeRelayUrl, tryNormalizeRelayUrl } from "../../protocol/network"
import {
  buildShopperPresetsDocument,
  byteLength,
  bytesToBase64Url,
  deriveShopperPresetsKey,
  MAX_SHOPPER_PRESETS_PLAINTEXT_BYTES,
  parseShopperPresetsEnvelope,
  requireShopperPubkey,
  selectLatestShopperPresetsEvent,
  serializeShopperPresetsEnvelope,
  SHOPPER_PRESETS_D_TAG,
  SHOPPER_PRESETS_FORMAT,
  SHOPPER_PRESETS_KDF,
  SHOPPER_PRESETS_NONCE_LENGTH,
  SHOPPER_PRESETS_VERSION,
  shopperPresetsDocumentSchema,
  type ShopperPresetsDocument,
  type ShopperPresetsEnvelope,
  type ShopperPresetsReadResult,
  type ShopperPresetsRevision,
  type ShopperPresetsValue,
} from "../../protocol/identity/shopper-presets"

const SHOPPER_PRESETS_MAX_READ_RELAYS = 6
const SHOPPER_PRESETS_CONNECT_TIMEOUT_MS = 2_000
const SHOPPER_PRESETS_FETCH_TIMEOUT_MS = 3_000
const SHOPPER_PRESETS_CONVERGENCE_ATTEMPTS = 3
const SHOPPER_PRESETS_CONVERGENCE_RETRY_MS = 100

export type ShopperPresetsWriteResult = {
  document: ShopperPresetsDocument
  envelope: ShopperPresetsEnvelope
  revision: ShopperPresetsRevision
  publish: PublishWithPlannerResult
}

export type ShopperPresetsProtocolDependencies = {
  signer?: AccountSigner
  fetchEvents?: typeof fetchSignedEventsFanoutDetailed
  getRelayLists?: typeof getRelayLists
  publishEvent?: typeof publishWithPlanner
  accountNetworkLocalStateRepository?: Pick<
    AccountNetworkLocalStateRepository,
    "get"
  >
  /** Live caller authority for final account-scoped relay admission. */
  shouldContinue?: () => boolean
  /** Explicit authenticated account. The requested preset owner is not proof. */
  authenticatedPubkey?: string | null
  /** Injectable durable owner-authority reader for deterministic tests. */
  readAccountRelaySettingsPlanningSnapshot?: typeof readDurableAccountRelaySettingsPlanningSnapshot
  readRelayUrls?: readonly string[]
  readRelayTargets?: readonly RelayTarget[]
  now?: () => number
  randomBytes?: (length: number) => Uint8Array
  waitForConvergenceRetry?: () => Promise<void>
}

function authenticatedShopperOwner(
  owner: string,
  authenticatedPubkey: string | null | undefined
): string | null {
  if (!authenticatedPubkey) return null
  try {
    return requireShopperPubkey(authenticatedPubkey) === owner ? owner : null
  } catch {
    return null
  }
}

async function readShopperRelayAuthority(
  owner: string,
  dependencies: ShopperPresetsProtocolDependencies
) {
  const authenticatedPubkey = authenticatedShopperOwner(
    owner,
    dependencies.authenticatedPubkey
  )
  if (!authenticatedPubkey) return null

  try {
    return await (
      dependencies.readAccountRelaySettingsPlanningSnapshot ??
      readDurableAccountRelaySettingsPlanningSnapshot
    )(owner)
  } catch (error) {
    if (dependencies.shouldContinue?.() === false) {
      throw new NostrSignerError("authority_changed")
    }
    if (
      error instanceof NostrSignerError &&
      error.code === "authority_changed"
    ) {
      throw error
    }
    return null
  }
}

function applyShopperRelayTransportAuthority(
  relayUrls: readonly string[],
  ownerSelectedRelayUrls: readonly string[]
): string[] {
  const ownerSelected = new Set(
    normalizeOwnerSelectedRelayUrls(ownerSelectedRelayUrls)
  )
  const remotelyEligible = new Set(
    normalizeSecureOrIsolatedE2eRelayUrls(relayUrls)
  )
  const accepted: string[] = []
  const seen = new Set<string>()
  for (const rawRelayUrl of relayUrls) {
    const normalized = tryNormalizeRelayUrl(rawRelayUrl)
    if (!normalized.ok || seen.has(normalized.url)) continue
    if (
      !remotelyEligible.has(normalized.url) &&
      !ownerSelected.has(normalized.url)
    ) {
      continue
    }
    seen.add(normalized.url)
    accepted.push(normalized.url)
  }
  return accepted
}

function secureRandomBytes(length: number): Uint8Array {
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error("Secure random values are unavailable")
  }
  return globalThis.crypto.getRandomValues(new Uint8Array(length))
}

export async function encryptShopperPresetsDocument(
  document: ShopperPresetsDocument,
  password: string,
  randomBytes: (length: number) => Uint8Array = secureRandomBytes
): Promise<ShopperPresetsEnvelope> {
  const plaintext = JSON.stringify(shopperPresetsDocumentSchema.parse(document))
  if (byteLength(plaintext) > MAX_SHOPPER_PRESETS_PLAINTEXT_BYTES) {
    throw new Error("Shopper preset document is too large")
  }
  const salt = randomBytes(SHOPPER_PRESETS_KDF.saltLength)
  const nonce = randomBytes(SHOPPER_PRESETS_NONCE_LENGTH)
  const key = await deriveShopperPresetsKey(password, salt)
  try {
    const ciphertext = xchacha20poly1305(key, nonce).encrypt(
      new TextEncoder().encode(plaintext)
    )
    return {
      format: SHOPPER_PRESETS_FORMAT,
      version: SHOPPER_PRESETS_VERSION,
      encryption: {
        kdf: "argon2id",
        parameters: {
          memoryKiB: SHOPPER_PRESETS_KDF.memoryKiB,
          iterations: SHOPPER_PRESETS_KDF.iterations,
          parallelism: SHOPPER_PRESETS_KDF.parallelism,
          keyLength: SHOPPER_PRESETS_KDF.keyLength,
        },
        salt: bytesToBase64Url(salt),
        cipher: "xchacha20-poly1305",
        nonce: bytesToBase64Url(nonce),
      },
      ciphertext: bytesToBase64Url(ciphertext),
    }
  } finally {
    key.fill(0)
  }
}

async function requireMatchingSigner(
  pubkey: string,
  signer: AccountSigner
): Promise<void> {
  if (
    (await signer.getPublicKey()).toLowerCase() !== requireShopperPubkey(pubkey)
  ) {
    throw new Error("The active signer does not match the shopper identity.")
  }
}

export async function fetchShopperPresets(
  pubkey: string,
  dependencies: ShopperPresetsProtocolDependencies = {}
): Promise<ShopperPresetsReadResult> {
  const owner = requireShopperPubkey(pubkey)
  const authenticatedOwnerPubkey = authenticatedShopperOwner(
    owner,
    dependencies.authenticatedPubkey
  )
  const ownerSettingsSnapshot = await readShopperRelayAuthority(
    owner,
    dependencies
  )
  const ownerSelectedRelayUrls = normalizeOwnerSelectedRelayUrls(
    ownerSettingsSnapshot?.settings.entries.flatMap((entry) =>
      entry.readEnabled || entry.writeEnabled ? [entry.url] : []
    ) ?? []
  )
  const resolveRelayLists = dependencies.getRelayLists ?? getRelayLists
  const relayListReadPlan = planRelayReads({
    intent: "relay_lists",
    authenticatedPubkey: authenticatedOwnerPubkey,
    ownerSelectedRelayUrls,
    settings: ownerSettingsSnapshot?.settings,
    signedRelayListAuthoritative:
      ownerSettingsSnapshot?.signedRelayListAuthoritative,
    maxRelays: SHOPPER_PRESETS_MAX_READ_RELAYS,
  })
  const relayLists = await resolveRelayLists([owner], {
    cacheOnly: false,
    relayUrls: relayListReadPlan.candidateRelayUrls,
    relayTargets: relayListReadPlan.relayTargets,
    maxRelayAttempts: relayListReadPlan.maxRelayAttempts,
    accountPubkey: owner,
    authenticatedPubkey: authenticatedOwnerPubkey,
    ownerSelectedRelayUrls: relayListReadPlan.ownerSelectedRelayUrls,
    appRelayUrls: relayListReadPlan.appRelayUrls,
    personalRelayUrls: relayListReadPlan.personalRelayUrls,
    independentRelayUrls: relayListReadPlan.independentRelayUrls,
    accountNetworkLocalStateRepository:
      dependencies.accountNetworkLocalStateRepository,
    shouldContinue: dependencies.shouldContinue,
  })
  const plan = planRelayReads({
    intent: "general",
    authors: [owner],
    relayLists,
    authenticatedPubkey: authenticatedOwnerPubkey,
    ownerSelectedRelayUrls,
    maxRelays: 12,
    settings: ownerSettingsSnapshot?.settings,
    signedRelayListAuthoritative:
      ownerSettingsSnapshot?.signedRelayListAuthoritative,
  })
  const plannedRelayUrls = dependencies.readRelayUrls
    ? dependencies.readRelayUrls
    : [
        ...config.appWriteRelayUrls,
        ...plan.hintRelayUrls,
        ...getCommerceWriteRelayUrls({
          settings: ownerSettingsSnapshot?.settings,
        }),
        ...plan.relayUrls,
        ...config.corePublicFallbackRelayUrls,
      ]
  const relayUrls = applyShopperRelayTransportAuthority(
    plannedRelayUrls,
    ownerSelectedRelayUrls
  )
  const executableRelaySet = new Set(relayUrls)
  const relayTargets = mergeRelayTargets(
    plan.relayTargets,
    dependencies.readRelayTargets ?? [],
    configuredRelayTargets({
      kind: "app",
      operation: "read",
      bucket: "author_readback",
    }),
    configuredRelayTargets({
      kind: "public_fallback",
      operation: "read",
      bucket: "core_public",
    }),
    relayTargetsFromUrls(
      getCommerceWriteRelayUrls({
        settings: ownerSettingsSnapshot?.settings,
      }),
      {
        kind: "owner_nip65",
        operation: "read",
        ownerPubkey: owner,
        selection: "write",
      }
    )
  ).filter((target) => executableRelaySet.has(target.url))
  if (relayUrls.length === 0)
    return { state: "unavailable", reason: "relay_read" }

  const filter: Filter = {
    kinds: [EVENT_KINDS.APPLICATION_DATA],
    authors: [owner],
    "#d": [SHOPPER_PRESETS_D_TAG],
    limit: 12,
  }
  const fetchEvents =
    dependencies.fetchEvents ?? fetchSignedEventsFanoutDetailed
  let result: Awaited<ReturnType<typeof fetchSignedEventsFanoutDetailed>>
  try {
    result = await fetchEvents(filter, {
      relayUrls,
      relayTargets,
      maxRelayAttempts: SHOPPER_PRESETS_MAX_READ_RELAYS,
      accountPubkey: owner,
      authenticatedPubkey: authenticatedOwnerPubkey,
      accountNetworkLocalStateRepository:
        dependencies.accountNetworkLocalStateRepository,
      shouldContinue: dependencies.shouldContinue,
      connectTimeoutMs: SHOPPER_PRESETS_CONNECT_TIMEOUT_MS,
      fetchTimeoutMs: SHOPPER_PRESETS_FETCH_TIMEOUT_MS,
    })
  } catch (error) {
    if (dependencies.shouldContinue?.() === false) {
      throw new NostrSignerError("authority_changed")
    }
    if (
      error instanceof NostrSignerError &&
      error.code === "authority_changed"
    ) {
      throw error
    }
    return { state: "unavailable", reason: "relay_read" }
  }
  const hasRelaySuccess =
    result.relays.some(({ status }) => status === "success") ||
    result.events.length > 0
  const latest = selectLatestShopperPresetsEvent(result.events, owner)
  if (!latest) {
    return hasRelaySuccess
      ? { state: "not_found" }
      : { state: "unavailable", reason: "relay_read" }
  }
  try {
    return {
      state: "found",
      envelope: parseShopperPresetsEnvelope(latest.content),
      revision: {
        eventId: latest.id,
        createdAt: latest.created_at ?? 0,
      },
    }
  } catch {
    return {
      state: "unavailable",
      reason: "invalid_envelope",
      revision: {
        eventId: latest.id,
        createdAt: latest.created_at ?? 0,
      },
    }
  }
}

async function verifyShopperPresetsConvergence({
  owner,
  eventId,
  createdAt,
  relayUrls,
  relayTargets,
  fetchEvents,
  accountNetworkLocalStateRepository,
  shouldContinue,
  waitForRetry,
}: {
  owner: string
  eventId: string
  createdAt: number
  relayUrls: readonly string[]
  relayTargets: readonly RelayTarget[]
  fetchEvents: typeof fetchSignedEventsFanoutDetailed
  accountNetworkLocalStateRepository?: Pick<
    AccountNetworkLocalStateRepository,
    "get"
  >
  shouldContinue?: () => boolean
  waitForRetry: () => Promise<void>
}): Promise<Extract<ShopperPresetsReadResult, { state: "found" }> | null> {
  const targets = Array.from(
    new Set(relayUrls.map((relayUrl) => normalizeRelayUrl(relayUrl)))
  )
  if (targets.length === 0) return null

  for (
    let attempt = 0;
    attempt < SHOPPER_PRESETS_CONVERGENCE_ATTEMPTS;
    attempt += 1
  ) {
    let result: Awaited<ReturnType<typeof fetchSignedEventsFanoutDetailed>>
    try {
      result = await fetchEvents(
        {
          kinds: [EVENT_KINDS.APPLICATION_DATA],
          authors: [owner],
          "#d": [SHOPPER_PRESETS_D_TAG],
          limit: 12,
        },
        {
          relayUrls: targets,
          relayTargets: mergeRelayTargets(relayTargets).filter((target) =>
            targets.includes(normalizeRelayUrl(target.url))
          ),
          accountPubkey: owner,
          authenticatedPubkey: owner,
          accountNetworkLocalStateRepository,
          shouldContinue,
          connectTimeoutMs: SHOPPER_PRESETS_CONNECT_TIMEOUT_MS,
          fetchTimeoutMs: SHOPPER_PRESETS_FETCH_TIMEOUT_MS,
        }
      )
    } catch (error) {
      if (shouldContinue?.() === false) {
        throw new NostrSignerError("authority_changed")
      }
      if (
        error instanceof NostrSignerError &&
        error.code === "authority_changed"
      ) {
        throw error
      }
      if (attempt < SHOPPER_PRESETS_CONVERGENCE_ATTEMPTS - 1) {
        await waitForRetry()
      }
      continue
    }

    const latest = selectLatestShopperPresetsEvent(result.events, owner)
    if (latest) {
      if (latest.id !== eventId) {
        const latestCreatedAt = latest.created_at ?? 0
        if (
          latestCreatedAt > createdAt ||
          (latestCreatedAt === createdAt && latest.id < eventId)
        ) {
          return null
        }
      } else {
        try {
          const envelope = parseShopperPresetsEnvelope(latest.content)
          const sourceRelayUrls = new Set(
            getEventSourceRelayUrls(latest).map((relayUrl) =>
              normalizeRelayUrl(relayUrl)
            )
          )
          const completedTargets = new Set(
            result.relays
              .filter(({ status }) => status === "success")
              .map(({ relayUrl }) => normalizeRelayUrl(relayUrl))
          )
          if (
            targets.some(
              (relayUrl) =>
                completedTargets.has(relayUrl) && sourceRelayUrls.has(relayUrl)
            )
          ) {
            return {
              state: "found",
              envelope,
              revision: {
                eventId: latest.id,
                createdAt: latest.created_at ?? 0,
              },
            }
          }
        } catch {
          return null
        }
      }
    }

    if (attempt < SHOPPER_PRESETS_CONVERGENCE_ATTEMPTS - 1) {
      await waitForRetry()
    }
  }

  return null
}

function getAcceptedRevisionTimestampFloor(
  acceptedRevision: ShopperPresetsRevision | null | undefined
): number {
  if (!acceptedRevision) return 0
  if (
    !Number.isSafeInteger(acceptedRevision.createdAt) ||
    acceptedRevision.createdAt < 0 ||
    acceptedRevision.createdAt === Number.MAX_SAFE_INTEGER
  ) {
    throw new Error("The accepted shopper preset revision is invalid.")
  }
  return acceptedRevision.createdAt
}

export async function publishShopperPresets({
  pubkey,
  value,
  password,
  appId,
  acceptedRevision,
  dependencies = {},
}: {
  pubkey: string
  value: ShopperPresetsValue | null
  password: string
  appId: ConduitAppId
  acceptedRevision?: ShopperPresetsRevision | null
  dependencies?: ShopperPresetsProtocolDependencies
}): Promise<ShopperPresetsWriteResult> {
  const owner = requireShopperPubkey(pubkey)
  const signer = dependencies.signer ?? getAccountSigner()
  if (!signer) {
    throw new Error("Connect a signer before syncing shopper presets.")
  }
  await requireMatchingSigner(owner, signer)

  const authenticatedDependencies = {
    ...dependencies,
    authenticatedPubkey: owner,
  }
  const current = await fetchShopperPresets(owner, authenticatedDependencies)
  if (current.state === "unavailable") {
    throw new Error(
      "A complete fresh preset read is required before publishing."
    )
  }

  const now = Math.floor((dependencies.now?.() ?? Date.now()) / 1_000)
  const previousCreatedAt =
    current.state === "found" ? current.revision.createdAt : 0
  const acceptedCreatedAt = getAcceptedRevisionTimestampFloor(acceptedRevision)
  const createdAt = Math.max(now, previousCreatedAt + 1, acceptedCreatedAt + 1)
  if (
    !Number.isSafeInteger(createdAt) ||
    createdAt < 0 ||
    createdAt >= Number.MAX_SAFE_INTEGER
  ) {
    throw new Error("The shopper preset revision timestamp is invalid.")
  }
  const document = buildShopperPresetsDocument({ value, updatedAt: createdAt })
  const envelope = await encryptShopperPresetsDocument(
    document,
    password,
    dependencies.randomBytes
  )
  const draft: UnsignedNostrEvent = {
    kind: EVENT_KINDS.APPLICATION_DATA,
    pubkey: owner,
    created_at: createdAt,
    tags: appendConduitClientTag([["d", SHOPPER_PRESETS_D_TAG]], appId),
    content: serializeShopperPresetsEnvelope(envelope),
  }
  const event = await signer.signEvent(draft)

  const publishEvent = dependencies.publishEvent ?? publishWithPlanner
  const publish = await publishEvent(event, {
    intent: "author_event",
    authorPubkey: owner,
    authenticatedPubkey: owner,
    accountPubkey: owner,
    accountNetworkLocalStateRepository:
      dependencies.accountNetworkLocalStateRepository,
    refreshRelayLists: false,
    deliveryMode: "standard",
    shouldContinue: dependencies.shouldContinue,
  })

  const convergenceRelayUrlSet = new Set(
    publish.successfulRelayUrls.map((relayUrl) => normalizeRelayUrl(relayUrl))
  )
  const convergenceRelayTargets = mergeRelayTargets(
    publish.plan.primaryRelayTargets,
    publish.plan.broadcastRelayTargets
  ).filter((target) =>
    convergenceRelayUrlSet.has(normalizeRelayUrl(target.url))
  )
  const convergenceReadTargets = planPublicEventReadbackTargets(
    convergenceRelayTargets
  )
  const convergence = await verifyShopperPresetsConvergence({
    owner,
    eventId: event.id,
    createdAt,
    relayUrls: publish.successfulRelayUrls,
    relayTargets: convergenceReadTargets,
    fetchEvents: dependencies.fetchEvents ?? fetchSignedEventsFanoutDetailed,
    accountNetworkLocalStateRepository:
      dependencies.accountNetworkLocalStateRepository,
    shouldContinue: dependencies.shouldContinue,
    waitForRetry:
      dependencies.waitForConvergenceRetry ??
      (() =>
        new Promise<void>((resolve) => {
          globalThis.setTimeout(resolve, SHOPPER_PRESETS_CONVERGENCE_RETRY_MS)
        })),
  })
  if (!convergence) {
    throw new Error(
      "The published shopper preset did not converge on relay storage."
    )
  }

  return {
    document,
    envelope: convergence.envelope,
    revision: convergence.revision,
    publish,
  }
}
