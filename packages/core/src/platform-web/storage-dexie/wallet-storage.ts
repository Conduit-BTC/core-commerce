import { db } from "./database"
import { getAccountSigner } from "../../engine/account/session-signer"
import { getNwcUriFingerprint } from "../../wallets/nwc/nwc"
import {
  getWalletDefaultUpdates,
  WalletRegistry,
  type SetWalletDefaultInput,
  type WalletDescriptor,
  type WalletNetwork,
  type WalletRegistryStore,
} from "../../engine/wallet/index"
import { readAuthSession } from "../storage/auth-session-store"

import type { NwcCredentialStore } from "../../engine/wallet/wallet-migration"

export function findMatchingNwcCredentialWalletIds(
  credentials: readonly {
    walletId: string
    providerId: string
    credential: string
  }[],
  uri: string
): string[] {
  const fingerprint = getNwcUriFingerprint(uri)
  return credentials.flatMap((credential) => {
    if (credential.providerId !== "nwc") return []
    try {
      return getNwcUriFingerprint(credential.credential) === fingerprint
        ? [credential.walletId]
        : []
    } catch {
      return []
    }
  })
}

/**
 * Registers one logical Connected Wallet per normalized NWC credential.
 *
 * The duplicate lookup and credential write share the same IndexedDB write
 * transaction so concurrent tabs cannot create two wallet descriptors for the
 * same external wallet connection.
 */
export async function registerNwcWalletAtomically(input: {
  store: NwcCredentialStore
  uri: string
  listWallets(): Promise<WalletDescriptor[]>
  register(): Promise<WalletDescriptor>
  ensureDefault(wallet: WalletDescriptor): Promise<void>
  shouldContinue?: () => boolean
}): Promise<{ wallet: WalletDescriptor; created: boolean }> {
  const normalizedUri = input.uri.trim()
  if (!normalizedUri) {
    throw new Error("Connected Wallet credential is required.")
  }

  return input.store.transaction(async () => {
    if (input.shouldContinue?.() === false)
      throw new Error("Wallet sign-in changed.")
    const existingWalletIds =
      await input.store.findWalletIdsByUri(normalizedUri)
    const registeredWallets = await input.listWallets()
    let existingWallet: WalletDescriptor | null = null
    for (const existingWalletId of existingWalletIds) {
      const registeredWallet = registeredWallets.find(
        (wallet) => wallet.id === existingWalletId
      )
      if (registeredWallet) {
        if (
          registeredWallet.kind !== "connected" ||
          registeredWallet.providerId !== "nwc" ||
          existingWallet
        ) {
          throw new Error("Connected Wallet registration is inconsistent.")
        }
        existingWallet = registeredWallet
        continue
      }

      // Repair an orphaned credential row inside this transaction before
      // recreating its missing public descriptor.
      await input.store.deleteNwcCredential(existingWalletId)
    }
    if (existingWallet) {
      if (input.shouldContinue?.() === false)
        throw new Error("Wallet sign-in changed.")
      return { wallet: existingWallet, created: false }
    }

    const wallet = await input.register()
    if (wallet.kind !== "connected" || wallet.providerId !== "nwc") {
      throw new Error("Connected Wallet registration is invalid.")
    }
    await input.store.putNwcCredential(wallet.id, normalizedUri)
    const saved = await input.store.getNwcCredential(wallet.id)
    if (saved !== normalizedUri) {
      throw new Error("Connected Wallet credential verification failed.")
    }
    await input.ensureDefault(wallet)
    const verifiedWallet = (await input.listWallets()).find(
      (candidate) => candidate.id === wallet.id
    )
    if (!verifiedWallet) {
      throw new Error("Connected Wallet descriptor verification failed.")
    }
    if (input.shouldContinue?.() === false)
      throw new Error("Wallet sign-in changed.")
    return { wallet: verifiedWallet, created: true }
  })
}

export class MarketWalletStore
  implements WalletRegistryStore, NwcCredentialStore
{
  constructor(private readonly database = db) {}

  async transaction<T>(operation: () => Promise<T>): Promise<T> {
    return this.database.transaction(
      "rw",
      [this.database.wallets, this.database.walletCredentials],
      operation
    )
  }

  async list(): Promise<WalletDescriptor[]> {
    return this.database.wallets.toArray()
  }

  async listVisible(ownerPubkey: string | null): Promise<WalletDescriptor[]> {
    return resolveWalletDefaults(await this.list(), ownerPubkey)
  }

  async put(wallet: WalletDescriptor): Promise<void> {
    await this.database.wallets.put(wallet)
  }

  async rename(walletId: string, label: string): Promise<void> {
    const signer = getAccountSigner()
    const owner = getWalletPreferenceOwner()
    await this.transaction(async () => {
      const [visible, wallet] = await Promise.all([
        this.listVisible(owner),
        this.database.wallets.get(walletId),
      ])
      if (!wallet || !visible.some((candidate) => candidate.id === walletId))
        throw new Error("Wallet is no longer available.")
      if (getAccountSigner() !== signer || getWalletPreferenceOwner() !== owner)
        throw new Error("Wallet sign-in changed.")
      // A projected default is read state; rename changes only the stored label.
      await this.database.wallets.put({ ...wallet, label })
      if (getAccountSigner() !== signer || getWalletPreferenceOwner() !== owner)
        throw new Error("Wallet sign-in changed.")
    })
  }

  async setDefault(input: SetWalletDefaultInput): Promise<void> {
    const signer = getAccountSigner()
    const owner = getWalletPreferenceOwner()
    await this.database.transaction(
      "rw",
      this.database.wallets,
      this.database.walletCredentials,
      async () => {
        const wallets = await this.listVisible(owner)
        if (
          getAccountSigner() !== signer ||
          getWalletPreferenceOwner() !== owner
        )
          throw new Error("Wallet sign-in changed.")
        const updates = new Map(
          getWalletDefaultUpdates(wallets, input).map((wallet) => [
            wallet.id,
            wallet,
          ])
        )
        const selected = wallets.find((wallet) => wallet.id === input.walletId)!
        const originals = new Map(
          (await this.list()).map((wallet) => [wallet.id, wallet])
        )
        const scope = walletDefaultScope(owner, selected.network)
        const scoped = wallets
          .filter((wallet) => wallet.network === selected.network)
          .map((wallet) => {
            const original = originals.get(wallet.id)!
            return {
              ...original,
              defaultIntentsByScope: {
                ...original.defaultIntentsByScope,
                [scope]: [...(updates.get(wallet.id) ?? wallet).defaultIntents],
              },
              updatedAt: input.updatedAt,
            }
          })
        await this.database.wallets.bulkPut(scoped)
        if (
          getAccountSigner() !== signer ||
          getWalletPreferenceOwner() !== owner
        )
          throw new Error("Wallet sign-in changed.")
      }
    )
  }

  async delete(id: string): Promise<void> {
    await this.database.transaction(
      "rw",
      this.database.wallets,
      this.database.walletCredentials,
      async () => {
        await this.database.walletCredentials.delete(id)
        await this.database.wallets.delete(id)
      }
    )
  }

  async findWalletIdsByUri(uri: string): Promise<string[]> {
    const credentials = await this.database.walletCredentials.toArray()
    return findMatchingNwcCredentialWalletIds(credentials, uri)
  }

  async putNwcCredential(walletId: string, uri: string): Promise<void> {
    const existing = await this.database.walletCredentials.get(walletId)
    const now = Date.now()
    await this.database.walletCredentials.put({
      walletId,
      providerId: "nwc",
      credential: uri,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    })
  }

  async getNwcCredential(walletId: string): Promise<string | null> {
    const credential = await this.database.walletCredentials.get(walletId)
    return credential?.providerId === "nwc" ? credential.credential : null
  }

  async deleteNwcCredential(walletId: string): Promise<void> {
    await this.database.walletCredentials.delete(walletId)
  }
}

function getWalletPreferenceOwner(): string | null {
  const signer = getAccountSigner()
  if (signer) return signer.pubkey
  // A retained remote account is local identity context, not signer authority.
  const session = readAuthSession()
  return session?.type === "nip46" ? session.userPubkey : null
}

function walletDefaultScope(
  owner: string | null,
  network: WalletNetwork
): string {
  return `${owner ?? "device"}:${network}`
}

function resolveWalletDefaults(
  wallets: WalletDescriptor[],
  owner: string | null
): WalletDescriptor[] {
  const scopedNetworks = new Set(
    wallets
      .filter((wallet) =>
        Object.hasOwn(
          wallet.defaultIntentsByScope ?? {},
          walletDefaultScope(owner, wallet.network)
        )
      )
      .map((wallet) => wallet.network)
  )
  const projected = wallets.map((wallet) => {
    const intents = scopedNetworks.has(wallet.network)
      ? (wallet.defaultIntentsByScope?.[
          walletDefaultScope(owner, wallet.network)
        ] ?? [])
      : wallet.defaultIntents
    return {
      ...wallet,
      defaultIntents: Array.isArray(intents)
        ? [...new Set(intents)].filter(
            (intent) =>
              (intent === "pay_invoice" || intent === "receive") &&
              wallet.capabilities.includes(intent)
          )
        : [],
    }
  })
  const counts = new Map<string, number>()
  for (const wallet of projected)
    for (const intent of wallet.defaultIntents) {
      const key = `${wallet.network}:${intent}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  // Ambiguous legacy markers require an explicit choice, not an arbitrary winner.
  return projected.map((wallet) => ({
    ...wallet,
    defaultIntents: wallet.defaultIntents.filter(
      (intent) => counts.get(`${wallet.network}:${intent}`) === 1
    ),
  }))
}

let walletStore: MarketWalletStore | null = null
let walletRegistry: WalletRegistry | null = null

export function getMarketWalletStore(): MarketWalletStore {
  walletStore ??= new MarketWalletStore()
  return walletStore
}

export function getMarketWalletRegistry(): WalletRegistry {
  walletRegistry ??= new WalletRegistry(getMarketWalletStore())
  return walletRegistry
}
