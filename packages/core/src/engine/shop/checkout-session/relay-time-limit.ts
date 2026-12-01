// Time limits on checkout's relay steps. A press on Send order or Hold to zap
// out must end on Orders, with a message, or in a visible state that itself
// ends; a relay that keeps a connection open and never answers would
// otherwise hold checkout on "Sending your order…" for good.
import {
  BuyerOrderPublishError,
  type BuyerMessageDeliveryResult,
} from "../../../protocol/orders/order-publish-rules"
import { stageOrderRelayDelivery } from "../../runtime/order-relay-delivery"
import type { CheckoutScope } from "./scope"

/** Above every bound a working relay step has (a read ends within about 31 s). */
export const CHECKOUT_RELAY_TIMEOUT_MS = 60_000

/**
 * The order publish's limit also covers the signer's approval of the order:
 * the order is signed inside the publish, before it is staged, and staging is
 * what the no-duplicate guarantee below turns on. A signer slower than the
 * limit ends here too, so the message names both.
 */
export const CHECKOUT_RELAY_TIMEOUT_MESSAGE =
  "Your signer or the relay didn't answer in time; the order was not sent. Try again."

export function checkoutRelayTimeoutMs(scope: CheckoutScope): number {
  return scope.deps?.relayTimeoutMs ?? CHECKOUT_RELAY_TIMEOUT_MS
}

/**
 * The longest a send waits for a lookup it can go on without: the seller's
 * inbox lookup checkout started when it opened, and order first's fresh
 * profile read. The inbox lookup's own bound (3 s to connect, 6 s to read);
 * the owner's ruling is 9 s.
 */
export const BEST_EFFORT_LOOKUP_MS = 9_000

export function bestEffortLookupMs(scope: CheckoutScope): number {
  return scope.deps?.bestEffortLookupMs ?? BEST_EFFORT_LOOKUP_MS
}

/**
 * `work`'s result, or `onTimeout()`'s once `timeoutMs` pass first. `work` is
 * not cancelled; a later failure of it is dropped.
 */
export async function withinRelayTimeLimit<T>(
  work: Promise<T>,
  onTimeout: () => T | Promise<T>,
  timeoutMs: number
): Promise<T> {
  void work.catch(() => {})
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs)
  })
  try {
    const first = await Promise.race([work.then((value) => ({ value })), limit])
    return first ? first.value : await onTimeout()
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Before the order is published: the seller's inbox lookup checkout started
 * when it opened, whose result the publish reuses. Best effort for at most
 * `BEST_EFFORT_LOOKUP_MS`; past it, or when the lookup failed, the publish
 * looks it up itself.
 */
export function waitForSellerInbox(scope: CheckoutScope): Promise<void> {
  return withinRelayTimeLimit(
    scope.waitForSellerInbox(),
    () => undefined,
    bestEffortLookupMs(scope)
  )
}

/** Throws the relay timeout message: the order was not sent. */
export function relayTimedOut(): never {
  throw new Error(CHECKOUT_RELAY_TIMEOUT_MESSAGE)
}

type OrderPublishGate = {
  shouldContinue: () => boolean
  stageOrderRelayDeliveryFn: typeof stageOrderRelayDelivery
}

/**
 * The order publish under the relay time limit. Core's publish hands the
 * order to a relay only after staging it (`onRecipientPrepared`), and the
 * staging runs through the gate given here. When the limit passes before
 * staging began, the gate refuses to stage from then on and the session
 * check fails, so this order never reaches a relay and "not sent" is true;
 * the buyer may send again without a duplicate. When staging began first,
 * the order may already be on a relay: the limit waits for the local staging
 * to settle and then fails as a staged order, which checkout routes to the
 * staged-order recovery path, never to a fresh retry. A relay that accepts
 * the order later, while this tab still runs the publish, starts its
 * post-acceptance work then (the buyer's own copy and the companion notice),
 * as checkout would have. `stage` is a test seam.
 */
export async function publishOrderWithinRelayTimeLimit(
  publish: (gate: OrderPublishGate) => Promise<BuyerMessageDeliveryResult>,
  {
    shouldContinue,
    timeoutMs,
    forgetAttempt,
    stage = stageOrderRelayDelivery,
  }: {
    shouldContinue: () => boolean
    timeoutMs: number
    /** Drops a remembered checkout attempt (forgetCheckoutOrderAttempt). */
    forgetAttempt: (orderId: string) => void
    stage?: typeof stageOrderRelayDelivery
  }
): Promise<BuyerMessageDeliveryResult> {
  let timedOut = false
  let staging: Promise<unknown> | null = null
  const work = publish({
    shouldContinue: () => (!timedOut || staging !== null) && shouldContinue(),
    stageOrderRelayDeliveryFn: (input, options) => {
      if (timedOut) {
        // Never staged, so never sent: drop the attempt core just remembered.
        forgetAttempt(input.lifecycle.orderId)
        relayTimedOut()
      }
      const staged = stage(input, options)
      staging = staged
      return staged
    },
  })
  return withinRelayTimeLimit(
    work,
    async () => {
      timedOut = true
      if (!staging) relayTimedOut()
      void work.then((late) => late.startPostAcceptanceWork?.()).catch(() => {})
      await staging.catch(() => {})
      throw new BuyerOrderPublishError(
        "No relay confirmed the order in time.",
        "write_started",
        null
      )
    },
    timeoutMs
  )
}
