import { config, type ProductTagEditResult } from "@conduit-markets/core"

export function getProductTagEditFeedback(
  result: ProductTagEditResult
): string | null {
  if (result.rejected.tooLong.length > 0) {
    return `Keep each tag to ${config.listing.tags.maxLength} characters or fewer.`
  }
  if (result.rejected.tooMany.length > 0) {
    return `Use ${config.listing.tags.max} tags or fewer.`
  }
  if (result.rejected.duplicates.length > 0) {
    return "Tag already added."
  }
  return null
}
