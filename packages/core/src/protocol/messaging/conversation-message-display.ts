// Display text for direct messages, moved from the ui package.

type LegacyOrderStatusMessage = {
  id: string
  type: number
  message: string
  paid: boolean
  shipped: boolean
  cancelled: boolean
}

function isLegacyOrderStatusMessage(
  value: unknown
): value is LegacyOrderStatusMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false

  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.id === "string" &&
    typeof candidate.type === "number" &&
    typeof candidate.message === "string" &&
    typeof candidate.paid === "boolean" &&
    typeof candidate.shipped === "boolean" &&
    typeof candidate.cancelled === "boolean"
  )
}

/** Render known application messages as readable text without changing the rumor. */
export function getConversationMessageDisplayContent(content: string): string {
  try {
    const parsed: unknown = JSON.parse(content)
    return isLegacyOrderStatusMessage(parsed) ? parsed.message : content
  } catch {
    return content
  }
}
