// Product social summary rules: reaction, comment, review and zap counts from a bag of social events.
import type { SignedPublicNostrEvent } from "../kernel"
import type { CachedProductSocialSummary } from "./model"

/** Internal: derive counters from a bag of social events. */
export function aggregateSocialCounts(
  events: readonly SignedPublicNostrEvent[]
): Pick<
  CachedProductSocialSummary,
  | "reactionCount"
  | "zapCount"
  | "zapAmountMsats"
  | "commentCount"
  | "reviewCount"
> {
  let reactionCount = 0
  let zapCount = 0
  let zapAmountMsats = 0
  let commentCount = 0
  let reviewCount = 0

  for (const event of events) {
    switch (event.kind) {
      case 7:
        reactionCount += 1
        break
      case 1111:
        commentCount += 1
        // Comments tagged as merchant-feedback / review variants count
        // both ways: surface still gets the comment, plus a review tally.
        if (event.tags.some(([k, v]) => k === "t" && v === "review")) {
          reviewCount += 1
        }
        break
      case 9735: {
        zapCount += 1
        const bolt11Tag = event.tags.find(([key]) => key === "bolt11")
        const amountTag = event.tags.find(([key]) => key === "amount")
        if (amountTag && amountTag[1]) {
          const parsed = Number(amountTag[1])
          if (Number.isFinite(parsed)) zapAmountMsats += parsed
        } else if (bolt11Tag) {
          // Decoding bolt11 is out of scope for the scaffold; counters
          // remain accurate even when amount tag is absent.
        }
        break
      }
      default:
        break
    }
  }

  return {
    reactionCount,
    zapCount,
    zapAmountMsats,
    commentCount,
    reviewCount,
  }
}

/** Test seam: aggregate counters without going through the queue. */
export const __aggregateSocialCounts = aggregateSocialCounts
