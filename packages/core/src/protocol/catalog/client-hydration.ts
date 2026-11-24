export const MERCHANT_PAGE_SIZE = 12

/** Request displayed identities and one additional page, never the catalog. */
export function getPagedMerchantPubkeys(
  pubkeys: readonly string[],
  visibleCount: number,
  pageSize = MERCHANT_PAGE_SIZE
): string[] {
  return Array.from(new Set(pubkeys)).slice(
    0,
    Math.max(0, visibleCount) + pageSize
  )
}

export function splitMerchantHydrationTargets({
  allMerchantPubkeys,
  visibleMerchantPubkeys,
}: {
  allMerchantPubkeys: readonly string[]
  visibleMerchantPubkeys: readonly string[]
}): {
  visibleMerchantPubkeys: string[]
  backgroundMerchantPubkeys: string[]
} {
  const visible = Array.from(new Set(visibleMerchantPubkeys))
  const visibleSet = new Set(visible)
  const background = Array.from(
    new Set(allMerchantPubkeys.filter((pubkey) => !visibleSet.has(pubkey)))
  )

  return {
    visibleMerchantPubkeys: visible,
    backgroundMerchantPubkeys: background,
  }
}

/** Keep browse profile reads tied to rows the shopper can currently use. */
export function getBrowseBackgroundHydrationPubkeys(input: {
  menuMerchantPubkeys: readonly string[]
  selectedMerchantPubkeys: readonly string[]
  searchMerchantPubkeys: readonly string[]
  isSearching: boolean
  storeMenuOpen: boolean
}): string[] {
  if (input.isSearching)
    return Array.from(
      new Set([
        ...input.searchMerchantPubkeys,
        ...(input.storeMenuOpen ? input.menuMerchantPubkeys : []),
        ...input.selectedMerchantPubkeys,
      ])
    )
  if (!input.storeMenuOpen) return [...input.selectedMerchantPubkeys]
  return Array.from(
    new Set([...input.menuMerchantPubkeys, ...input.selectedMerchantPubkeys])
  )
}
