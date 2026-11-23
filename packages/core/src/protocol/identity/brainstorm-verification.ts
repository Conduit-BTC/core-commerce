export function parseBrainstormVerification(
  value: unknown,
  expectedPubkey: string
): boolean {
  const invalid = () => new Error("Brainstorm returned an invalid verification")
  if (
    !value ||
    typeof value !== "object" ||
    !("code" in value) ||
    value.code !== 200 ||
    !("data" in value) ||
    !value.data ||
    typeof value.data !== "object" ||
    !("results" in value.data) ||
    !Array.isArray(value.data.results) ||
    value.data.results.length !== 1
  ) {
    throw invalid()
  }
  const result: unknown = value.data.results[0]
  if (
    !result ||
    typeof result !== "object" ||
    !("pubkey" in result) ||
    result.pubkey !== expectedPubkey ||
    !("verified" in result) ||
    typeof result.verified !== "boolean"
  ) {
    throw invalid()
  }

  // Only the positive verification signal is used. Scores, raw report counts
  // and the provider's flagged verdict do not affect the existing badge.
  return result.verified
}
