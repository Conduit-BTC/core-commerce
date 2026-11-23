import type { Profile } from "../../protocol/identity/model"
import { EVENT_KINDS } from "../../protocol/kernel"
import { getProfiles, type ProfileBatchQuery } from "../../legacy/commerce"
import { appendConduitClientTag } from "../runtime/nip89-app-identity"
import type { ConduitAppId } from "../../protocol/kernel"
import { getAccountSigner } from "./session-signer"
import type { UnsignedNostrEvent } from "../ports/nostr-event-signer"
import {
  projectProfileContent,
  type SelectedProfileContext,
} from "../../protocol/identity/profile-frontier"
import {
  createSelectedProfileContext,
  retainSelectedProfileRows,
} from "./profile-cache"
import { publishWithPlanner } from "../../legacy/relay-publish"
import { assertSafeReplaceablePublish } from "../../protocol/kernel"
import {
  hasOwnProfileField,
  assertProfileAddressChoice,
  buildNip01ProfilePublishContent,
  getNextProfileEventCreatedAt,
  ProfilePublishSupersededError,
  assertProfilePublishRetained,
  type PublishProfileOptions,
} from "../../protocol/identity/profile-payload"

export type ProfileFetchOptions = Omit<
  ProfileBatchQuery,
  "pubkeys" | "onProgress"
>

export async function fetchProfileContext(
  pubkey: string,
  opts: ProfileFetchOptions = {}
): Promise<SelectedProfileContext> {
  const key = pubkey.trim()
  const result = await getProfiles({ ...opts, pubkeys: [key] })
  return (
    result.profileContexts[key] ?? createSelectedProfileContext({ pubkey: key })
  )
}

/** Display-only compatibility wrapper. Actions should consume the selected context. */
export async function fetchProfile(
  pubkey: string,
  opts: ProfileFetchOptions = {}
): Promise<Profile> {
  const key = pubkey.trim()
  const result = await getProfiles({ ...opts, pubkeys: [key] })
  return result.data[key] ?? { pubkey: key }
}

export async function publishProfile(
  profile: Omit<Profile, "pubkey">,
  appId: ConduitAppId,
  options: PublishProfileOptions = {}
): Promise<Profile> {
  return (await publishProfileContext(profile, appId, options)).profile
}

let profileWriteTail: Promise<unknown> = Promise.resolve()
export async function publishProfileContext(
  profile: Omit<Profile, "pubkey">,
  appId: ConduitAppId,
  options: PublishProfileOptions = {}
): Promise<SelectedProfileContext> {
  const signer = getAccountSigner()
  if (!signer) throw new Error("Signer not connected")
  const owner = await signer.getPublicKey()
  const run = () =>
    publishProfileContextUnlocked(profile, appId, {
      ...options,
      shouldContinue: () =>
        getAccountSigner() === signer && options.shouldContinue?.() !== false,
    })
  if (typeof navigator !== "undefined" && navigator.locks)
    return navigator.locks.request(`conduit:profile-write:${owner}`, run)
  const pending = profileWriteTail.then(run, run)
  profileWriteTail = pending.catch(() => undefined)
  return pending
}

async function publishProfileContextUnlocked(
  profile: Omit<Profile, "pubkey">,
  appId: ConduitAppId,
  options: PublishProfileOptions = {},
  rebaseAttempt = 0
): Promise<SelectedProfileContext> {
  buildNip01ProfilePublishContent({ profile })
  const signer = getAccountSigner()
  if (!signer) throw new Error("Signer not connected")
  const assertCurrentSession = () => {
    if (options.shouldContinue?.() === false || getAccountSigner() !== signer) {
      throw new Error(
        "The connected account changed. Review the profile before saving again."
      )
    }
  }
  assertCurrentSession()
  const pubkey = await signer.getPublicKey()
  assertCurrentSession()
  const authenticatedPubkey =
    options.authenticatedPubkey?.trim().toLowerCase() === pubkey.toLowerCase()
      ? pubkey
      : null
  const latest = await fetchProfileContext(pubkey, {
    authenticatedPubkey,
    accountPubkey: authenticatedPubkey,
    shouldContinue: options.shouldContinue,
    skipCache: true,
    priority: "visible",
    requireCompleteEvidence: true,
    evidenceScope: "profile_edit",
  })
  assertCurrentSession()
  const observed = latest.freshness === "observed" && !!latest.frontier
  const newProfile =
    latest.freshness === "unobserved" &&
    latest.readComplete &&
    latest.persistence !== "unavailable"
  if (
    (!observed && !newProfile) ||
    (latest.frontier?.validity === "malformed" && !latest.readComplete)
  ) {
    throw new Error(
      "The current profile could not be confirmed. Refresh it before saving."
    )
  }

  if (options.expectedLightningAddress !== undefined) {
    // Address-only edits must never repair malformed profile content by erasing
    // unknown fields. A separate profile repair remains an explicit operation.
    if (latest.frontier?.validity === "malformed")
      throw new Error(
        "Repair your profile before changing its Lightning address."
      )
    assertProfileAddressChoice(
      latest.frontier?.rawContent,
      options.expectedLightningAddress
    )
  }

  // Build NIP-01 snake_case content, merging partial edits onto loaded context.
  const content = buildNip01ProfilePublishContent({
    profile,
    latestProfile: latest.profile,
    latestContent: latest.frontier?.rawContent,
  })
  if (options.expectedLightningAddress !== undefined) {
    // Explicit address edits own both receiving fields. Leaving legacy lud06
    // would keep a cleared address or a competing destination discoverable.
    if (
      !hasOwnProfileField(profile, "lud16") ||
      Object.keys(profile).some((field) => field !== "lud16")
    )
      throw new Error("Choose the public Lightning address to save.")
    delete content.lud06
  }
  const draft: UnsignedNostrEvent = {
    kind: EVENT_KINDS.PROFILE,
    pubkey: pubkey,
    created_at: getNextProfileEventCreatedAt(latest.frontier?.eventCreatedAt),
    tags: appendConduitClientTag([], appId),
    content: JSON.stringify(content),
  }
  const replaceableSafety =
    options.expectedLightningAddress === undefined
      ? undefined
      : {
          profileAddressPatch: {
            previousContent: latest.frontier?.rawContent ?? "{}",
            nextContent: draft.content,
          },
        }
  assertSafeReplaceablePublish(draft, replaceableSafety)
  assertCurrentSession()
  const event = await signer.signEvent(draft)
  assertCurrentSession()
  if (options.expectedLightningAddress !== undefined) {
    const current = await fetchProfileContext(pubkey, {
      authenticatedPubkey,
      accountPubkey: authenticatedPubkey,
      shouldContinue: options.shouldContinue,
      skipCache: true,
      priority: "visible",
      requireCompleteEvidence: true,
      evidenceScope: "profile_edit",
    })
    assertCurrentSession()
    if (
      current.frontier?.validity === "malformed" ||
      (!current.frontier &&
        (!current.readComplete || current.persistence === "unavailable"))
    )
      throw new ProfilePublishSupersededError()
    assertProfileAddressChoice(
      current.frontier?.rawContent,
      options.expectedLightningAddress
    )
    if (
      current.frontier?.eventId !== latest.frontier?.eventId ||
      current.freshness !== latest.freshness
    ) {
      if (rebaseAttempt >= 2) throw new ProfilePublishSupersededError()
      // Discard stale signed bytes and merge only the intended address into the
      // latest complete metadata. The same account must approve the new event.
      return publishProfileContextUnlocked(
        profile,
        appId,
        options,
        rebaseAttempt + 1
      )
    }
  }
  await publishWithPlanner(event, {
    replaceableSafety,
    intent: "author_event",
    authorPubkey: pubkey,
    authenticatedPubkey,
    accountPubkey: authenticatedPubkey,
    shouldContinue: options.shouldContinue,
  })
  assertCurrentSession()

  const publishedProfile = projectProfileContent(pubkey, event.content)

  // Reconcile against the commit-time frontier so a concurrent tab cannot
  // replace stronger profile evidence with this row after the network step.
  const retention = await retainSelectedProfileRows([
    {
      ...publishedProfile,
      rawContent: event.content,
      eventId: event.id,
      eventCreatedAt: event.created_at,
      sourceRelayUrls: [],
      cachedAt: Date.now(),
    },
  ])
  const retainedProfile = retention.rows[0]
  assertProfilePublishRetained(retainedProfile, event)

  return createSelectedProfileContext({
    pubkey,
    row: retainedProfile,
    observed: true,
  })
}
