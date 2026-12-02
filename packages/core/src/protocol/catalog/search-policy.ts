export const MARKET_SEARCH_SETTLE_MS = 350
/** The default of the app's `search.minRemoteQueryLength`. */
const MARKET_SEARCH_MIN_NETWORK_QUERY_LENGTH = 2

/** Search reads are user-driven; a rejection must not trigger another burst. */
export const MARKET_SEARCH_QUERY_POLICY = {
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const

/** `minLength` is the app's `search.minRemoteQueryLength`. */
export function isRemoteMarketSearchEligible(
  query: string,
  minLength: number = MARKET_SEARCH_MIN_NETWORK_QUERY_LENGTH
): boolean {
  return query.trim().length >= minLength
}
