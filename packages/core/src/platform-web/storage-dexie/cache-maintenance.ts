import type { Table } from "dexie"
import { config } from "../../config"
import { db } from "./database"

const CACHE_SCOPE_KEY = "conduit:commerce-cache-scope:v1"
const FALLBACK_CACHE_PRUNE_HIGH_WATER_BYTES = 35 * 1024 * 1024
const FALLBACK_CACHE_PRUNE_TARGET_BYTES = 24 * 1024 * 1024
const CACHE_PRUNE_FRESH_MS = 24 * 60 * 60 * 1_000
const STORAGE_PRESSURE_HIGH_WATER_RATIO = 0.7
export const SHOPPER_TRUST_SNAPSHOT_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000
export const SHOPPER_TRUST_SNAPSHOT_MAX_ROWS = 500

function getCommerceCacheScope(): string {
  return JSON.stringify({
    lightningNetwork: config.lightningNetwork,
    relayUrl: config.relayUrl,
    defaultRelays: config.defaultRelays,
    commerceRelayUrls: config.commerceRelayUrls,
    publicRelayUrls: config.publicRelayUrls,
    corePublicFallbackRelayUrls: config.corePublicFallbackRelayUrls,
    commerceDiscoveryRelayUrls: config.commerceDiscoveryRelayUrls,
    searchIndexRelayUrls: config.searchIndexRelayUrls,
    dmDeclarationDiscoveryRelayUrls: config.dmDeclarationDiscoveryRelayUrls,
    commerceDmFallbackRelayUrls: config.commerceDmFallbackRelayUrls,
    dmInboxDefaultRelayUrls: config.dmInboxDefaultRelayUrls,
    dmCompatibilityOrderRelayUrls: config.dmCompatibilityOrderRelayUrls,
    zapRelayUrls: config.zapRelayUrls,
  })
}

export async function ensureCommerceCacheScope(): Promise<void> {
  if (typeof window === "undefined") return

  const nextScope = getCommerceCacheScope()
  const currentScope = window.localStorage.getItem(CACHE_SCOPE_KEY)

  if (currentScope === nextScope) return

  await Promise.all([
    db.products.clear(),
    // Signed tombstones are monotonic protocol evidence, not a relay-scoped
    // cache. Keep them across relay/config scope changes so a later omission
    // cannot resurrect a product that was already observed as deleted.
    // Shipping option frontiers are likewise intentionally absent here: a
    // relay/config change cannot erase a previously observed stronger price.
    db.profiles.clear(),
    // Private histories are durable account evidence, never relay-scope cache.
    db.relayLists.clear(),
    db.productSocialSummaries.clear(),
    db.nip05Verifications.clear(),
    db.shopperTrustSnapshots.clear(),
  ])

  window.localStorage.setItem(CACHE_SCOPE_KEY, nextScope)
}

async function pruneTableByCachedAt(
  table: Table,
  options: {
    estimatedRowBytes: number
    highWaterBytes: number
    targetBytes: number
    freshMs: number
  }
): Promise<void> {
  const count = await table.count()
  const estimatedBytes = count * options.estimatedRowBytes
  if (estimatedBytes <= options.highWaterBytes) return

  const targetRowCount = Math.ceil(
    options.targetBytes / options.estimatedRowBytes
  )
  const deleteCount = Math.max(0, count - targetRowCount)
  if (deleteCount === 0) return

  const staleBefore = Date.now() - options.freshMs
  const staleRows = await table
    .orderBy("cachedAt")
    .filter((row) => {
      const cachedAt = (row as { cachedAt?: unknown }).cachedAt
      return typeof cachedAt === "number" && cachedAt < staleBefore
    })
    .limit(deleteCount)
    .primaryKeys()
  if (staleRows.length === 0) return
  await table.bulkDelete(staleRows)
}

export function shopperTrustSnapshotIsExpired(
  cachedAt: number,
  now = Date.now()
): boolean {
  return now - cachedAt > SHOPPER_TRUST_SNAPSHOT_RETENTION_MS
}

/**
 * Pairwise trust projections are privacy-sensitive convenience data. Enforce
 * a hard age and count bound independently of browser storage pressure.
 */
export async function pruneShopperTrustSnapshots(
  now = Date.now()
): Promise<void> {
  if (typeof window === "undefined") return

  const staleBefore = now - SHOPPER_TRUST_SNAPSHOT_RETENTION_MS
  await db.shopperTrustSnapshots.where("cachedAt").below(staleBefore).delete()

  const count = await db.shopperTrustSnapshots.count()
  const overflow = count - SHOPPER_TRUST_SNAPSHOT_MAX_ROWS
  if (overflow <= 0) return
  const oldestKeys = await db.shopperTrustSnapshots
    .orderBy("cachedAt")
    .limit(overflow)
    .primaryKeys()
  await db.shopperTrustSnapshots.bulkDelete(oldestKeys)
}

export async function pruneCommerceCaches(): Promise<void> {
  if (typeof window === "undefined") return

  await pruneShopperTrustSnapshots()

  const storageEstimate =
    typeof navigator !== "undefined" && navigator.storage?.estimate
      ? await navigator.storage.estimate()
      : undefined
  const storageUsage = storageEstimate?.usage
  const storageQuota = storageEstimate?.quota

  // Product cache pruning should protect the browser, not define catalog truth.
  // When the browser exposes quota telemetry, only prune under real storage
  // pressure; otherwise fall back to a conservative per-table byte estimate.
  if (
    typeof storageUsage === "number" &&
    typeof storageQuota === "number" &&
    storageQuota > 0 &&
    storageUsage / storageQuota < STORAGE_PRESSURE_HIGH_WATER_RATIO
  ) {
    return
  }

  await Promise.all([
    pruneTableByCachedAt(db.products, {
      estimatedRowBytes: 2_500,
      highWaterBytes: FALLBACK_CACHE_PRUNE_HIGH_WATER_BYTES,
      targetBytes: FALLBACK_CACHE_PRUNE_TARGET_BYTES,
      freshMs: CACHE_PRUNE_FRESH_MS,
    }),
    pruneTableByCachedAt(db.relayLists, {
      estimatedRowBytes: 900,
      highWaterBytes: FALLBACK_CACHE_PRUNE_HIGH_WATER_BYTES,
      targetBytes: FALLBACK_CACHE_PRUNE_TARGET_BYTES,
      freshMs: CACHE_PRUNE_FRESH_MS,
    }),
    pruneTableByCachedAt(db.productSocialSummaries, {
      estimatedRowBytes: 500,
      highWaterBytes: FALLBACK_CACHE_PRUNE_HIGH_WATER_BYTES,
      targetBytes: FALLBACK_CACHE_PRUNE_TARGET_BYTES,
      freshMs: CACHE_PRUNE_FRESH_MS,
    }),
    pruneTableByCachedAt(db.nip05Verifications, {
      estimatedRowBytes: 300,
      highWaterBytes: FALLBACK_CACHE_PRUNE_HIGH_WATER_BYTES,
      targetBytes: FALLBACK_CACHE_PRUNE_TARGET_BYTES,
      freshMs: CACHE_PRUNE_FRESH_MS,
    }),
  ])
}
