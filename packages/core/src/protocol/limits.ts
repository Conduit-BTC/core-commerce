// Ceilings: the fixed bounds core reads, parses and writes within.
//
// None of these is a setting. A store setting may lower some of them (its
// key is named beside the value) and is validated at or below the ceiling;
// nothing raises one. Each comment says why the value is fixed. The modules
// that used to define these re-export them under the same names.

// Listings (kind 30402). Listings from every app are parsed against these,
// so one store cannot change what another store's listings must fit.

/** Longest product title, in UTF-16 code units: the parser drops longer listings. */
export const MAX_PRODUCT_TITLE_LENGTH = 200
/** Longest product summary, in characters: the parser's bound for any app's listing. */
export const PRODUCT_SUMMARY_MAX_LENGTH = 5000
/** Most images read from one listing: bounds the media one listing can make a shopper load. */
export const MAX_PRODUCT_IMAGE_CANDIDATES = 12
/** Most tags on a listing; `listing.tags.max` may lower it. Listings are read up to it. */
export const MAX_PRODUCT_TAG_COUNT = 24
/** Longest tag, in characters; `listing.tags.maxLength` may lower it. */
export const MAX_PRODUCT_TAG_LENGTH = 40
/** Most options per listing family; `listing.variations.maxAxes` may lower it. */
export const MAX_PRODUCT_VARIATION_AXES = 3
/** Most combinations (and values per option); `listing.variations.maxCombinations` may lower it. */
export const MAX_PRODUCT_VARIATION_COUNT = 64
/** Longest option value; `listing.variations.maxValueLength` may lower it. */
export const MAX_PRODUCT_VARIATION_VALUE_LENGTH = 40
/** The largest stock count a listing or the seller's inventory holds: a signed 32-bit integer, as stored. */
export const MAX_STOCK = 2_147_483_647

// Profiles (kind 0).

/**
 * Longest value, in UTF-16 code units, the profile form accepts per field;
 * `profile.maxLengths` may lower each. Profiles are shared by every app, so
 * a store cannot write longer ones than others read.
 */
export const PROFILE_FIELD_MAX_LENGTHS = {
  name: 50,
  displayName: 100,
  about: 500,
  nip05: 100,
  lud16: 100,
} as const

// Private messages and orders.

/** Largest private file read or sent (NIP-17 kind 15), in bytes; `messages.maxAttachmentBytes` may lower what an app sends. */
export const MAX_PRIVATE_FILE_BYTES = 8 * 1024 * 1024
/** Longest commerce message text kept, in characters: messages from other apps are read up to it. */
export const COMMERCE_MESSAGE_MAX_LENGTH = 4000
/** Longest order, status or shipping note, in characters: notes from other apps are read up to it. */
export const ORDER_NOTE_MAX_LENGTH = 2000

// Checkout links. The link format is shared with the sites that make links.

/** Largest checkout-link fragment, in bytes: links over it are refused before parsing. */
export const CHECKOUT_INTENT_MAX_FRAGMENT_BYTES = 8 * 1024
/** Largest decoded checkout-link JSON, in bytes. */
export const CHECKOUT_INTENT_MAX_JSON_BYTES = 6 * 1024
/** Most lines in a checkout link; `checkout.limits.maxLines` may lower it. */
export const CHECKOUT_INTENT_MAX_ITEMS = 20
/** Most units of one line in a checkout link; `checkout.limits.maxQuantityPerLine` may lower it. */
export const CHECKOUT_INTENT_MAX_QUANTITY_PER_LINE = 99
/** Most units in a checkout link: the cart's own bound, so a link can not overfill it. */
export const CHECKOUT_INTENT_MAX_UNITS = 100

// Payments.

/** How long a payment claim holds an order: one tab pays, another waits; shorter risks paying twice. */
export const ORDER_PAYMENT_CLAIM_LEASE_MS = 15_000
/** How long a payment-proof delivery claim holds an order, for the same reason. */
export const ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS = 30_000
/** The largest tip, in sats (1 BTC): `tips.minSats` and `tips.presetsSats` stay at or below it. */
export const TIP_MAX_SATS = 100_000_000

// Accounts and browsing.

/** Shortest shopper-presets password, in characters: the encryption's safety floor, not a policy. */
export const SHOPPER_PRESET_PASSWORD_MIN_CHARACTERS = 16
/** Largest browse page (`browse.pageSizes`): one page's reads and rendering stay bounded. */
export const BROWSE_PAGE_SIZE_MAX = 100
/** Most profiles one relay read returns per relay: `search.accountCandidateLimit` stays at or below it. */
export const ACCOUNT_SEARCH_CANDIDATE_MAX = 24
