// Types
export * from "./types"

// Everything exported by name from the layered folders
export * from "./exports"
export * from "./protocol/shipping/countries"

// Schemas
export * from "./schemas"

// Utils
export * from "./utils"
export * from "./protocol/network/network-target-safety"
export {
  type ConduitBrowserLocation,
  type ConduitAppTarget,
  isConduitMarketOrigin,
  isConduitMerchantOrigin,
  buildMerchantOrderReviewUrl,
  type MarketCheckoutLinkItem,
} from "./protocol/kernel/app-links"
export {
  inferConduitAppOrigin,
  buildMarketProductShareUrl,
  buildMarketCheckoutBuyUrl,
  buildMarketCheckoutCartUrl,
} from "./engine/catalog/app-links"
export {
  CHECKOUT_INTENT_MAX_FRAGMENT_BYTES,
  CHECKOUT_INTENT_MAX_JSON_BYTES,
  CHECKOUT_INTENT_MAX_ITEMS,
  CHECKOUT_INTENT_MAX_UNITS,
  type CheckoutIntentItem,
  type CheckoutIntent,
  type CheckoutIntentError,
  type CheckoutIntentParseResult,
  isCheckoutPartnerCode,
} from "./protocol/checkout/checkout-intent"
export { parseCheckoutIntentFragment } from "./engine/shop/checkout-intent"
export * from "./protocol/checkout/checkout-partner-registry"
export * from "./protocol/checkout/checkout-source-domain"
export * from "./protocol/checkout/checkout-attribution"

// Wallets
export * from "./engine/wallet"

// Build provenance
export {
  conduitBuildInfo,
  getCommitUrl,
  normalizeRepositoryUrl,
  type ConduitBuildInfo,
} from "./build-info"

export { getClientErrorMessage } from "./protocol/kernel/client-error"

export {
  buildBugReportUrl,
  getBugReportAppLabel,
  type BugReportAppId,
  type BugReportUrlInput,
} from "./bug-report"

// Pricing
export {
  DEFAULT_PRICING_RATE_MAX_AGE_MS,
  DEFAULT_PRODUCT_PRICE_CURRENCY,
  DEFAULT_SHOPPER_PRICE_PREFERENCE,
  MSATS_PER_SAT,
  SATS_PER_BTC,
  SUPPORTED_PRODUCT_PRICE_CURRENCIES,
  SUPPORTED_SHOPPER_DISPLAY_CURRENCIES,
  canonicalizeProductPrice,
  canonicalizeShippingCost,
  compareCommercePrices,
  formatApproxUsdFromSats,
  formatBitcoinBaseUnits,
  formatFiatPrice,
  formatSourcePrice,
  getCurrencyAmountStep,
  getCurrencyFractionDigits,
  getPriceSats,
  getShippingCostSats,
  getShopperPriceDisplay,
  getShopperCardPriceDisplay,
  getProductCardPriceDisplay,
  type CardPriceLabel,
  getShopperSatsDisplay,
  isBtcLikeCurrency,
  isFiatCurrencyCode,
  isMsatsLikeCurrency,
  isPricingRateQuoteFresh,
  isSatsLikeCurrency,
  isSupportedCommercePriceCurrency,
  isSupportedShopperDisplayCurrency,
  isUsdCurrencyCode,
  normalizeCommercePrice,
  normalizeCurrencyAmount,
  normalizeCurrencyCode,
  normalizeCurrencyIdentity,
  normalizeShopperPricePreference,
  type BitcoinDisplayUnit,
  type CommercePriceNormalizationOptions,
  type ShopperDisplayCurrency,
  type ShopperPriceDisplay,
  type ShopperPriceDisplayOptions,
  type ShopperPriceDisplayState,
  type ShopperPricePreference,
} from "./protocol/pricing"
export {
  BTC_USD_RATE_QUERY_KEY,
  getBtcUsdRateQueryKey,
  BTC_USD_RATE_REFRESH_INTERVAL_MS,
  BTC_USD_RATE_STALE_MS,
  fetchBtcUsdRate,
  getConfiguredBtcUsdRate,
  getConfiguredPricingRateQuote,
  isBtcUsdRateQuoteFresh,
} from "./platform-web/rates/btc-usd-rate"
export { useBtcUsdRate, useDisplayBtcUsdRate } from "./react/useBtcUsdRate"
export { fetchTrustedPricingRateQuote } from "./platform-web/rates/trusted-rate-provider"
export type { TrustedPricingRateOptions } from "./platform-web/rates/trusted-rate-provider"
export type {
  BtcUsdRateQuote,
  CommerceShippingCostLike,
  CommercePriceSortDirection,
  CommercePriceLike,
  CommercePriceNormalization,
  CurrencyAmountNormalization,
  PricingRateInput,
  SourcePriceQuote,
  SupportedProductPriceCurrency,
} from "./protocol/pricing"

// Config
export {
  APP_RELAY_REGISTRY_VERSION,
  applyE2eRelayIsolation,
  CANONICAL_APP_BACKPLANE_RELAYS,
  CANONICAL_APP_READ_RELAYS,
  CANONICAL_APP_RELAY_DEFINITIONS,
  CANONICAL_APP_WRITE_RELAYS,
  CANONICAL_COMMERCE_DISCOVERY_RELAYS,
  CANONICAL_COMMERCE_DM_FALLBACK_RELAYS,
  CANONICAL_CORE_PUBLIC_FALLBACK_RELAYS,
  CANONICAL_DEFAULT_RELAYS,
  CANONICAL_DM_DECLARATION_DISCOVERY_RELAYS,
  CANONICAL_DM_COMPATIBILITY_ORDER_RELAYS,
  CANONICAL_SEARCH_INDEX_RELAYS,
  CANONICAL_ZAP_PUBLIC_RELAYS,
  config,
  configure,
  defineConduitConfig,
  isConduitConfigured,
  getRelayBucketConfigs,
  isRetiredDefaultRelayUrl,
  resolveDmCompatibilityOrderRoutingEnabled,
  resolveE2eRelayIsolation,
  isMockPayments,
  isSignet,
  isTestnet,
  isMainnet,
  type AppRelayDefinition,
  type AppRelayNip65Mode,
  type ConduitCheckoutFlow,
  type ConduitConfig,
  type ConduitConfigInput,
  type ConduitNetworkConfigInput,
  type ConduitSettingsInput,
  type RelayBucketConfig,
  type RelayBucketId,
} from "./config"

// Database
export {
  db,
  pruneCommerceCaches,
  subscribeToWalletDescriptorChanges,
  subscribeToShoppingCartChanges,
  subscribeToProductCacheChanges,
  pruneShopperTrustSnapshots,
  shopperTrustSnapshotIsExpired,
  SHOPPER_TRUST_SNAPSHOT_MAX_ROWS,
  SHOPPER_TRUST_SNAPSHOT_RETENTION_MS,
  type StoredOrder,
  type ConduitDB,
  type MerchantInventoryProduct,
  type StoredMessage,
  type CachedProduct,
  type CachedProductTombstone,
  type CachedShippingOptionFrontier,
  type ProductDeletionDeliveryJob,
  type ProductListingDeliveryJob,
  type ProductListingDeliveryState,
  type ProductListingRelayDelivery,
  type ProductListingRelayDeliveryStatus,
  type ProductListingRelayTarget,
  type LocalProductWriteIntent,
  type LocalProductWriteFrontier,
  type LocalProductShippingJob,
  type LocalProductStockCheckpoint,
  type ProductDeletionDeliveryState,
  type ProductDeletionRelayDelivery,
  type ProductDeletionRelayDeliveryStatus,
  type ProductDeletionRelayRole,
  type ProductDeletionRelayTarget,
  type CachedProfile,
  type CachedOrderMessage,
  type DeclaredInboxDeclarationEventEvidence,
  type InboxDeclarationEventEvidence,
  type InboxDeclarationEvidenceRecord,
  type InboxDeclarationEvidenceState,
  type MalformedInboxDeclarationEventEvidence,
  type NormalizedInboxDeclarationPubkey,
  type SignedEmptyInboxDeclarationEventEvidence,
  type CachedNip05Verification,
  type CachedShopperTrustCoverage,
  type CachedShopperTrustSignal,
  type CachedShopperTrustSignalState,
  type CachedShopperTrustSnapshot,
  type StoredPaymentAttempt,
  type StoredMerchantPendingInvoice,
  type StoredWalletCredential,
  type StoredShoppingCart,
  type OrderLifecycle,
  type OrderLifecycleItem,
  type OrderLifecyclePhase,
  type OrderCheckoutMode,
  type OrderPublicZapSigner,
  type OrderBuyerIdentityKind,
  type OrderGuestContact,
  type OrderAddressValidity,
  type OrderShippingZoneEligibility,
  type OrderDeliveryRoute,
  type OrderRelayDelivery,
  type OrderRelayDeliveryRecord,
  type OrderRelayDeliveryStatus,
  type OrderDeliveryStatus,
  type OrderInvoiceStatus,
  type OrderPaymentStatus,
  type OrderPaymentTarget,
  type OrderProofDeliveryStatus,
  type OrderZapReceiptStatus,
} from "./db"

// Context
export {
  AuthProvider,
  useAuth,
  getAuthSignerReadiness,
  type AuthContextValue,
} from "./react/AuthContext"
export {
  hasNip07,
  isTransientNip07ConnectError,
} from "./platform-web/signers/auth-connect"
export type {
  AuthStatus,
  AuthSignerReadiness,
  RemoteSignerRecoveryState,
} from "./protocol/identity/auth-connection"
export {
  ConduitSessionProvider,
  useConduitSession,
  type ConduitSessionContextValue,
  type ConduitSessionProviderProps,
} from "./react/ConduitSessionContext"

// Hooks
export { useProjectTipReceipt } from "./react/useProjectTipReceipt"
export { useNip07Availability } from "./react/useNip07Availability"
export {
  useProfile,
  type UseProfileOptions,
  type UseProfileResult,
} from "./react/useProfile"
export {
  useNip05Verification,
  type Nip05TrustStatus,
  type UseNip05VerificationResult,
} from "./react/useNip05Verification"
export {
  useUnreadDirectMessageCount,
  type UnreadDirectMessageCountState,
} from "./react/useUnreadDirectMessageCount"
export {
  getProfileSearchQueryKey,
  selectProfileSearchPhaseResult,
  useProfileSearch,
  type UseProfileSearchOptions,
  type UseProfileSearchResult,
} from "./react/useProfileSearch"
export {
  getProfileQueryPerspectiveKey,
  getProfileSingletonQueryKey,
  useProfiles,
  type UseProfilesOptions,
  type UseProfilesResult,
} from "./react/useProfiles"
export {
  useShopperTrustEvidence,
  type UseShopperTrustEvidenceOptions,
  type UseShopperTrustEvidenceResult,
} from "./react/useShopperTrustEvidence"
export {
  prepareAccountNetworkPreferencesPresentation,
  useAccountNetworkPreferences,
  type AccountNetworkPreferencesState,
  type AccountNetworkPreferencesStatus,
  type UseAccountNetworkPreferencesResult,
} from "./react/useAccountNetworkPreferences"
export {
  useAccountNetworkSettings,
  type AccountNetworkMediaServerController,
  type AccountNetworkSettingsController,
  type PrepareAccountNetworkSettingsChangeInput,
} from "./react/useAccountNetworkSettings"
export type {
  AccountNetworkReviewChangedObject,
  AccountNetworkSettingsOperationKind,
  AccountNetworkSettingsOperationPhase,
  AccountNetworkSettingsOperationView,
  PreparedAccountNetworkSettingsChange,
} from "./protocol/network/account-network-settings-view"
export {
  defaultPrivateInboxRelayUrls,
  ensurePrivateInbox,
  type EnsurePrivateInboxDependencies,
  type EnsurePrivateInboxInput,
  type EnsurePrivateInboxOutcome,
  type EnsurePrivateInboxStatus,
} from "./engine/account/private-inbox-setup"
export {
  usePrivateInboxSetup,
  type UsePrivateInboxSetupResult,
} from "./react/usePrivateInboxSetup"
export {
  INBOX_DECLARATION_QUERY_KEY,
  useInboxDeclaration,
  type InboxDeclarationStatus,
  type UseInboxDeclarationOptions,
  type UseInboxDeclarationResult,
} from "./react/useInboxDeclaration"
export {
  useMediaServerPreferences,
  type UseMediaServerPreferencesOptions,
} from "./react/useMediaServerPreferences"
export type {
  MediaServerDraftActionResult,
  MediaServerPreferenceViewStatus,
  MediaServerPreferencesView,
  MediaServerPublishPhase,
  UseMediaServerPreferencesResult,
} from "./protocol/identity/media-server-list"
export { useProductImageUpload } from "./react/useProductImageUpload"
export type {
  ProductImageUploadController,
  ProductImageUploadRequest,
} from "./protocol/catalog/product-image-plan"
export {
  useUpdateProfile,
  type UseUpdateProfileOptions,
} from "./react/useUpdateProfile"
export { useCommerceInbox } from "./react/useCommerceInbox"

export * from "./engine/shop/public-feed-read-scope"

// Moved from the ui package
export {
  baselineRolesFromRows,
  desiredRolesFromRows,
  hasUnpublishedRelayRoleChanges,
  reconcileRelaySettingsDraftRows,
} from "./engine/account/relay-settings-draft"
export { useSignerPairing } from "./react/useSignerPairing"
export {
  useOptimisticConversationMessages,
  type OptimisticConversationMessage,
  type OptimisticConversationScope,
  type OptimisticMessageDeliveryState,
} from "./react/useOptimisticConversationMessages"
export { useTimeBoundaryNow } from "./react/useTimeBoundaryNow"
export {
  AMBER_INSTALL_URL,
  androidSignerConnectUrl,
  claveConnectUrl,
  getSignerPlatform,
  type SignerEnvironmentInput,
  type SignerPlatform,
} from "./platform-web/signers/signer-platform"
export { clearLocalKeyClipboard } from "./platform-web/signers/local-key-clipboard"
export { matchesConversationSearch } from "./protocol/messaging/conversation-search"
export {
  formatProductReference,
  getConversationPreview,
  type OrderAmountFormatter,
} from "./protocol/orders/order-conversation-display"
export { getConversationMessageDisplayContent } from "./protocol/messaging/conversation-message-display"

// Moved from apps/market
export {
  cartItemsMatchCurrentProducts,
  createCartItemFromProduct,
  getCartCommerceFingerprint,
  getCartCostSummary,
  getCartFulfillmentLane,
  getCartItemFulfillmentType,
  getCartItemKey,
  getCartItemStockEvidenceForAvailability,
  getCartItemStockForAvailability,
  getCartLineFulfillmentId,
  getCartProductAvailability,
  getCartPublicZapPolicy,
  getCartPurchaseReference,
  getCartTotals,
  getProductAddAvailability,
  groupCartPurchases,
  isCartAvailabilityReadComplete,
  isCartProductAvailabilityBlocking,
  isSameCartLineFulfillment,
  parsePersistedCart,
  rebuildCurrentCartItems,
  selectCartLine,
  type CartAvailabilityReadDecision,
  type CartItem,
  type CartItemFulfillment,
  type CartItemIdentity,
  type CartItemInput,
  type CartItemStockEvidence,
  type CartProductAvailability,
  type CartPurchaseGroup,
} from "./protocol/cart/cart-model"
export { getCartAvailabilityReadDecision } from "./engine/shop/cart-availability-read"
export {
  getCartShippingDestinationEligibility,
  getCartShippingOptionCoordinates,
  getCartShippingOptionsAvailable,
  hasPhysicalItemsMissingShippingZone,
  prepareCartFulfillment,
} from "./protocol/shipping/cart-shipping-options"
export { allocateShippingPolicyCosts } from "./protocol/shipping/shipping-policy-pricing"
export {
  resolveProductCartFulfillment,
  type ProductCartFulfillmentResolution,
} from "./protocol/catalog/product-cart-fulfillment"
export {
  cartItemInputFromProductSelection,
  getDefaultProductSelection,
  getProductSelectionForAxisValue,
  getProductSelectionImages,
  type MarketProductFamily,
} from "./protocol/catalog/variation-selection"
export { getProductSelection } from "./engine/shop/variation-selection"
export {
  filterProductsByFacets,
  getCategoryFacetOptions,
  getCategorySuggestionOptions,
  getStoreFacetOptions,
  normalizeFacetValues,
  type FacetOption,
} from "./protocol/catalog/product-facets"
export { diversifyMerchantProductOrder } from "./protocol/catalog/product-feed-diversity"
export {
  getCatalogAuthorKey,
  getCatalogAuthorPubkeys,
  retainedFollowSnapshotSupersedesLive,
} from "./protocol/catalog/product-catalog-read"
export {
  getDefaultCatalogSource,
  getProductCatalogQueryKey,
  getProductCatalogReadScope,
  isPerspectiveMarketplaceRead,
  isProductDiscoveryReadIncomplete,
  refreshProductCatalogSources,
  type ProductCatalogReadInput,
} from "./engine/shop/product-catalog-read"
export {
  getBrowseSearchKey,
  getProductShippingPresetEligibility,
  isPriceSort,
  mergeProductSearchResults,
  sortStoreFacetOptionsByRecentPublisher,
  type MarketBrowseSearch,
  type MarketBrowseSortOption,
  type MarketProductCardView,
  type MerchantIdentityView,
} from "./protocol/catalog/browse-model"
export {
  getGlobalProductSearchQueryKey,
  isMarketBrowseRefreshStale,
  refreshMarketBrowseData,
} from "./engine/shop/browse-model"
export {
  excludeDiscoveredSellers,
  filterSellersByName,
  getSellerEligibilityState,
  groupDiscoveredSellers,
  type SellerEligibilityState,
} from "./protocol/catalog/seller-directory"
export {
  isSellerCatalogEvidenceIncomplete,
  isSellerDirectoryUnavailable,
} from "./engine/shop/seller-directory"
export {
  hasAuthoritativeQuerySnapshot,
  selectProgressiveProductFrontier,
} from "./protocol/catalog/progressive-product-frontier"
export { createProgressiveCatalogQuery } from "./react/progressiveCatalogQuery"
export {
  MERCHANT_PAGE_SIZE,
  getBrowseBackgroundHydrationPubkeys,
  getPagedMerchantPubkeys,
  splitMerchantHydrationTargets,
} from "./protocol/catalog/client-hydration"
export { mergeRelayHintsByPubkey } from "./protocol/network/relay-hint-merge"
export { getProductSourceRelayHintsByPubkey } from "./engine/shop/client-hydration"
export { resolveProfileReference } from "./protocol/identity/profile-refs"
export {
  ACCOUNT_SUGGESTION_LIMIT,
  limitAccountMatches,
} from "./protocol/identity/account-search"
export {
  MARKET_SEARCH_QUERY_POLICY,
  MARKET_SEARCH_SETTLE_MS,
  isRemoteMarketSearchEligible,
} from "./protocol/catalog/search-policy"
export {
  CART_READINESS_LEASE_MS,
  CART_READINESS_MAX_CONCURRENT_READS,
  LNURL_METADATA_LEASE_MS,
  LNURL_PREFLIGHT_TIMEOUT_MS,
  deriveMerchantCartReadinessState,
  deriveMerchantCheckoutCapability,
  type MerchantCartReadinessState,
  type MerchantCheckoutCapability,
  type MerchantLnurlPreflight,
} from "./protocol/cart/cart-readiness"
export { createBoundedLimiter } from "./engine/shop/cart-readiness"
export {
  getMerchantPaymentLud16,
  getMerchantPaymentProfileState,
  getMerchantPaymentReadiness,
  type MerchantPaymentProfileState,
  type MerchantPaymentReadiness,
} from "./protocol/checkout/merchant-payment-readiness"
export {
  isCartHudPreparationEnabled,
  reconcileCartHudMerchant,
  type CartHudCheckoutCapability,
} from "./protocol/cart/cart-hud"
export {
  buildShippingAddressFromForm,
  getFastCheckoutUnavailableReasons,
  getInvoiceCheckoutUnavailableReasons,
  getShippingCheckoutState,
  getShippingRegionRequirement,
  getShippingStepBlockingMessage,
  getValidationErrorFields,
  isFastCheckoutEligible,
  isFastCheckoutInputPending,
  normalizeCheckoutPhone,
  sanitizeShippingPhoneInput,
  validateGuestContactFields,
  validateGuestShippingFields,
  validateShippingFields,
  type ShippingCheckoutState,
  type ShippingFieldKey,
  type ShippingFormState,
  type ShippingValidationError,
} from "./protocol/checkout/checkout-validation"
export {
  bindCheckoutReferral,
  getCheckoutReferralClaim,
} from "./engine/shop/checkout-referral"
export { clearCheckoutReferral } from "./platform-web/storage/checkout-referral-store"
export { checkoutReferralSessionFence } from "./platform-web/storage/checkout-referral-session-store"
export { captureCheckoutIntentFragment } from "./engine/shop/checkout-intent-stage"
export {
  clearStagedCheckoutIntent,
  getStagedCheckoutIntent,
} from "./platform-web/storage/checkout-intent-stage-store"
export { prepareCheckoutIntent } from "./engine/shop/checkout-intent-import"
export type {
  CheckoutImportError,
  CheckoutImportPreparation,
} from "./protocol/checkout/checkout-intent-import"
export {
  getHudZapAuthorizationBindingMismatch,
  getHudZapAuthorizationRejection,
  type HudZapAuthorization,
} from "./protocol/checkout/hud-zap-intent"
export {
  armHudZapIntent,
  consumeHudZapIntent,
} from "./engine/shop/hud-zap-intent"
export {
  DEFAULT_CHECKOUT_SHIPPING,
  getIdentityBoundShippingPreset,
  getShippingFormFromPreset,
} from "./protocol/checkout/checkout-session"
export {
  CHECKOUT_PRICE_REFRESH_TIMEOUT_MS,
  assertCheckoutItemsAvailable,
  assertClaimedZapAuthorization,
  findCheckoutOrderRecoveryForPurchase,
  getCheckoutBuyerIdentity,
  getCheckoutWalletState,
  getFreshPricingRateInput,
  initializeCheckoutShippingSession,
  payCheckoutNow,
  placeCheckoutOrder,
  readCheckoutShippingCapabilityInitialization,
  resolveCheckoutOrderAttempt,
  resolveCheckoutOrderAttemptAfterPaymentProgress,
  type CheckoutAvailabilityRefresh,
  type CheckoutMode,
  type CheckoutNavigate,
  type CheckoutScope,
  type CheckoutSessionDependencies,
  type CheckoutWalletState,
} from "./engine/shop/checkout-session/index"
export {
  SHIPPING_VALIDATION_FIELDS,
  buildBuyerNote,
  buildContactNote,
  buildGuestContact,
  buildLifecycleItems,
  buildShippingAddress,
  computeAddressValidity,
  getCheckoutEvidenceCheckingLabel,
  getShippingZoneEligibilityForItems,
  isValidationField,
  validateCheckoutDetails,
  type CheckoutForm,
  type CheckoutStep,
} from "./protocol/checkout/checkout-form"
export {
  deriveCheckoutAutoZapState,
  deriveCheckoutEligibility,
  type CheckoutAutoZapInput,
  type CheckoutEligibility,
  type CheckoutEligibilityInput,
  type CheckoutPricingRefreshState,
} from "./protocol/checkout/checkout-eligibility"
export {
  clearCheckoutShippingSession,
  pruneExpiredCheckoutShippingSession,
  writeCheckoutShippingSession,
} from "./platform-web/storage/checkout-session-store"
export {
  doesCartMatchOrderAttempt,
  hasCheckoutPaymentProgress,
  requiresAcceptedOrderPaymentContinuation,
} from "./protocol/checkout/checkout-order-attempt"
export { findCheckoutOrderRecovery } from "./engine/shop/checkout-order-attempt"
export {
  forgetCheckoutOrderAttempt,
  listCheckoutOrderAttemptIds,
  rememberCheckoutOrderAttempt,
} from "./platform-web/storage/checkout-order-attempt-store"
export type { CheckoutAuthorizationResult } from "./protocol/checkout/checkout-authorization"
export { authorizeCurrentCheckoutItems } from "./engine/shop/checkout-authorization"
export {
  createSessionGuestOrderSigningIdentity,
  getSessionGuestOrderSigningIdentity,
  isCurrentGuestOrderSigningIdentity,
  type GuestOrderSigningIdentity,
} from "./engine/shop/guest-order-identity"
export {
  clearSessionGuestOrderSigningIdentity,
  listSessionGuestOrderIds,
  pruneExpiredSessionGuestOrderSigningIdentities,
} from "./platform-web/storage/guest-order-identity-store"
export {
  LEGACY_CART_STORAGE_KEY,
  type CartPurchaseClaim,
} from "./protocol/cart/cart-repository-rules"
export {
  addCartRepositoryItem,
  clearCartRepository,
  clearCartRepositoryPurchase,
  consumeCartPurchase,
  decrementCartRepositoryItem,
  incrementCartRepositoryItem,
  refreshAndIncrementCartRepositoryItem,
  removeCartRepositoryItem,
} from "./engine/shop/cart-repository"
export {
  captureCartPurchase,
  getCartRepositorySnapshot,
  installCheckoutIntentPurchase,
  subscribeToCartRepository,
} from "./platform-web/storage-dexie/shopping-cart-repository"
export { inferMerchantOrigin } from "./engine/catalog/merchant-links"
export {
  clearOrderPaymentClaim,
  readOrderPaymentClaim,
  rememberOrderPaymentClaim,
} from "./platform-web/storage/order-payment-session-store"
export {
  savePaymentAttempt,
  updatePaymentAttempt,
} from "./platform-web/storage-dexie/payment-attempt-repository"
export {
  getNwcPaymentReadiness,
  marketWalletPaymentCoordinator,
} from "./engine/wallet/wallet-payment-coordinator"
export type { WalletPaymentConstraint } from "./protocol/checkout/wallet-readiness"
export { getKnownWalletPaymentConstraint } from "./engine/wallet/wallet-readiness"
export { prepareGuestProjectTip } from "./engine/shop/guest-project-tip"
export {
  AMBIGUOUS_PAYMENT_WARNING,
  isAmbiguousCheckoutPaymentError,
  type CheckoutPaymentTarget,
} from "./protocol/checkout/payment-rails"
export { payCheckoutInvoice } from "./engine/wallet/payment-rails"
export {
  getCheckoutOrderPaymentTarget,
  getCheckoutPaymentTargetValue,
  type CheckoutPaymentTargetOption,
} from "./protocol/checkout/checkout-payment-target"
export {
  getCheckoutPaymentTargetOptions,
  resolveCheckoutPaymentTarget,
} from "./engine/shop/checkout-payment-target"
export {
  buildCheckoutPricingIntent,
  buildDefaultZapContent,
  getCheckoutPublicZapSigner,
  getCheckoutShippingCost,
  getCheckoutZapVisibility,
  getLnurlReadyForCheckoutPayment,
  isCheckoutPublicZapMode,
  isPublicZapContentEditable,
  type CheckoutPaymentStage,
  type CheckoutZapMode,
  type CheckoutZapRequestDraft,
  type SignedCheckoutZapRequest,
} from "./protocol/checkout/checkout-payment"
export {
  buildZapRequestContent,
  getCheckoutZapTargetAddress,
  recoverCheckoutZapTargetAddress,
  requestCheckoutLnurlInvoice,
} from "./engine/shop/checkout-payment"
export { getMerchantProfileAuthenticatedPubkey } from "./protocol/identity/merchant-trust-context"
export {
  assessOrderPaymentAddress,
  type OrderPaymentAddressUpdate,
} from "./protocol/checkout/order-payment-address"
export {
  checkOrderPaymentAddressForRenewal,
  checkOrderPaymentAddressUpdate,
} from "./engine/shop/order-payment-address"
export {
  getDeliveryNotice,
  shouldPreserveCheckoutOrderAttempt,
} from "./protocol/orders/order-publish-rules"
export {
  publishBuyerOrderMessage,
  type BuyerOrderSigningIdentity,
} from "./engine/shop/order-publish"
export {
  mergeBuyerOrderConversations,
  type BuyerConversation,
} from "./protocol/orders/buyer-order-conversations"
export {
  canClaimPriorExpiredInvoiceReport,
  deriveBuyerOrderActions,
  getPersistedRetryTarget,
  getRetryZapMode,
  isGeneralPaymentRetryEligible,
  isPriorExpiredInvoiceReportable,
  isRenewableInvoiceUnchanged,
  type BuyerOrderActionFlags,
} from "./protocol/orders/buyer-order-actions"
export {
  canObserveOrderPublicZapReceipt,
  canSubmitExternalPaymentReport,
} from "./protocol/checkout/order-payment-rules"
export {
  getOrderPaymentState,
  isMerchantInvoicePaymentActionBound,
  isOrderPaymentRunning,
  observeOrderPublicZapReceipt,
  prepareMerchantInvoicePaymentAction,
  resendOrderProof,
  runOrderMerchantInvoicePayment,
  runOrderPayment,
  runOrderPaymentWithRenewedInvoice,
  runOrderPrivateFallback,
  submitExternalPaymentProof,
  subscribeOrderPayment,
  validateMerchantInvoicePaymentAction,
  type OrderPaymentContext,
  type OrderPaymentDependencies,
} from "./engine/shop/order-payment-service"
export { getNextOrderPaymentLeaseExpiry } from "./protocol/checkout/order-payment-recovery"
export { reconcileOrderPaymentForDisplay } from "./engine/shop/order-payment-recovery"
export { runOrderRetryPayment } from "./engine/shop/order-payment-retry"
export {
  canClaimManualInvoiceReport,
  deriveManualInvoiceAccess,
  deriveOrderHeaderStatus,
  getOrderFilterPhase,
  isBuyerOrderPaid,
  isCompletedMerchantStatus,
  type OrderHeaderStatus,
  type OrderViewModel,
} from "./protocol/orders/order-view"
export {
  buildBuyerOrderPaymentContext,
  buildBuyerOrderRows,
  buildOrderViewModel,
  checkMerchantInvoiceUse,
  confirmBuyerPaymentAddressUpdate,
  continueAcceptedBuyerCheckout,
  continueBuyerPrivateFallback,
  expireGuestOrderSession,
  findRequestedBuyerOrder,
  finishAcceptedOrderRecovery,
  loadBuyerOrderLifecycles,
  loadBuyerPaymentAttempt,
  payBuyerMerchantInvoice,
  prepareBuyerMerchantInvoice,
  renewExpiredBuyerInvoice,
  reportBuyerExternalPayment,
  reportPriorExpiredBuyerInvoice,
  resendBuyerOrderProof,
  resumeBuyerReceiptObservers,
  retryBuyerOrderPayment,
  retryStagedOrderDelivery,
  sendBuyerOrderReply,
  withBuyerPaymentAttempt,
  type BuyerOrderActionDependencies,
  type BuyerOrderCart,
  type BuyerOrderRow,
  type BuyerOrderScope,
  type BuyerPaymentChoice,
  type MerchantInvoiceUseCheck,
} from "./engine/shop/order-tracking/index"
export {
  useBuyerOrderDetail,
  type BuyerOrderDetail,
} from "./react/useBuyerOrderDetail"
export {
  buyerOrderQueryKeys,
  useBuyerOrders,
  type BuyerOrders,
} from "./react/useBuyerOrders"
export { useSelectedBuyerOrder } from "./react/useSelectedBuyerOrder"
export {
  useMerchantOrder,
  type AcceptedOrderNotice,
  type MerchantOrder,
} from "./react/useMerchantOrder"
export {
  useMerchantOrderActions,
  type MerchantOrderActions,
} from "./react/useMerchantOrderActions"
export {
  useMerchantOrderStock,
  type MerchantOrderStock,
} from "./react/useMerchantOrderStock"
export {
  merchantOrderQueryKeys,
  useMerchantOrders,
  type MerchantOrders,
} from "./react/useMerchantOrders"
export {
  useCheckoutActions,
  type CheckoutActions,
} from "./react/useCheckoutActions"
export {
  useCheckoutIntentImport,
  type CheckoutIntentGateState,
  type CheckoutIntentNavigate,
} from "./react/useCheckoutIntentImport"
export { useCheckoutOffer, type CheckoutOffer } from "./react/useCheckoutOffer"
export {
  useCheckoutSession,
  type CheckoutRouterNavigate,
  type CheckoutSession,
} from "./react/useCheckoutSession"
export { getShopperPreferencesSaveBlockers } from "./protocol/identity/shopper-preferences-validation"
export {
  createStorefrontFollowState,
  deriveStorefrontFollowControl,
  isStorefrontFollowScopeEqual,
  storefrontFollowReducer,
  type StorefrontFollowSaveState,
} from "./protocol/identity/storefront-follow-state"
export type { ShopperPresetsUnlockPolicy } from "./platform-web/storage/shopper-presets-store"
export { fetchStoreProducts } from "./engine/shop/store-products"
export { useCart } from "./react/useCart"
export {
  getCartAvailabilityBlockingMessage,
  getCartAvailabilityVerificationMessage,
} from "./protocol/cart/cart-availability-messages"
export {
  merchantLnurlPreflightQueryOptions,
  normalizeMerchantLnurlAddress,
  useCartLnurlPreflights,
  useCartReadiness,
  useMerchantLnurlPreflight,
  type MerchantCartReadiness,
  type MerchantCartRefreshResult,
} from "./react/useCartReadiness"
export { useProductCartFulfillment } from "./react/useProductCartFulfillment"
export { useBrainstormVerification } from "./react/useBrainstormVerification"
export {
  useMerchantTrustContext,
  type MerchantTrustContext,
} from "./react/useMerchantTrustContext"
export {
  ShopperPresetsProvider,
  useShopperPresets,
  type ShopperPresetsUnlockState,
} from "./react/useShopperPresets"
export { useShopperPricing } from "./react/useShopperPricing"

// Moved from apps/merchant
export {
  canMerchantIssueOrderInvoice,
  getMerchantConversationCommunication,
  getMerchantConversationPhase,
  getMerchantConversationQueue,
  getMerchantConversationState,
  getMerchantOrderFulfillment,
  getMerchantOrderPhase,
  getMerchantOrderPlacedAt,
  getMerchantOrderSelection,
  getMerchantOrderSummary,
  isMerchantConversationActiveFulfillment,
  isMerchantGuestOrder,
  sortMerchantConversations,
  type MerchantOrderCommunication,
  type MerchantOrderSort,
  type OrderPhaseTab,
  type OrderQueueTab,
} from "./protocol/orders/merchant-order-phase"
export {
  INVOICE_CURRENCY_OPTIONS,
  deriveMerchantOrderStockView,
  deriveMerchantOrderView,
  isReopenConfirmationCurrent,
  journalStockDecision,
  normalizeInvoiceCurrencyChoice,
  type MerchantOrderStockView,
  type MerchantOrderView,
  type MerchantReopenInput,
  type MerchantStockDecisionReader,
  type StockDeliveryState,
} from "./protocol/orders/merchant-order-view"
export {
  getMerchantNwcAddressStatus,
  getMerchantPaymentVerificationCandidates,
  type MerchantNwcAddressStatus,
  type MerchantPaymentVerificationCandidate,
} from "./protocol/orders/merchant-payment-verification"
export {
  publishMerchantWalletPaymentConfirmation,
  verifyMerchantPaymentCandidates,
} from "./engine/merchant/merchant-payment-verification"
export type { MerchantPaymentConfirmationInput } from "./protocol/orders/order-payment-release"
export {
  confirmMerchantPayment,
  publishMerchantPaymentConfirmation,
} from "./engine/merchant/order-payment-release"
export { prepareShippingUpdate } from "./protocol/orders/shipping-update"
export {
  buildMerchantOrderActionView,
  captureMerchantPaymentConfirmationTarget,
  isMerchantOrderActionSurfacePending,
  resolveMerchantPaymentConfirmationSelection,
  type MerchantPaymentConfirmationTarget,
} from "./protocol/orders/merchant-order-action-view"
export { runExclusiveOrderAction } from "./engine/merchant/merchant-order-action"
export {
  advanceMerchantOrderStatus,
  assertBuyerHasNostrInbox,
  assertPaidForFulfillment,
  commitMerchantOrderInventory,
  confirmMerchantOrderPayment,
  createMerchantFulfilmentStores,
  createMerchantOrderInvoice,
  getUnsettledStockDeliveries,
  publishMerchantInventoryProduct,
  recoverMerchantOrderStockUpdate,
  reopenMerchantOrder,
  resendMerchantOrderInvoice,
  resumeAcceptedOrderPublication,
  retryMerchantAcceptancePublication,
  runMerchantOrderStockUpdate,
  sendMerchantOrderNote,
  sendMerchantShippingUpdate,
  settleMerchantOrderStockUpdate,
  type MerchantFulfilmentDependencies,
  type MerchantFulfilmentStores,
  type MerchantInvoiceForm,
  type MerchantOrderAuthority,
  type MerchantOrderScope,
  type MerchantShippingDraft,
  type MerchantStockUpdatePayload,
  type MerchantStockUpdateResult,
  type StockDeliveryUpdate,
} from "./engine/merchant/fulfilment/index"
export type {
  MerchantInvoiceActionSource,
  MerchantPendingInvoice,
} from "./protocol/orders/merchant-invoice-rules"
export type { MerchantPendingInvoiceStore } from "./engine/ports/merchant-pending-invoice-store"
export {
  createDefaultMerchantInvoiceModule,
  createMerchantInvoiceModule,
  loadMerchantInvoiceReceivingAuthority,
  type CreateMerchantInvoiceInput,
  type MerchantInvoiceDependencies,
  type MerchantInvoiceSelection,
} from "./engine/merchant/merchant-invoice"
export { classifyMerchantTipPaymentError } from "./engine/merchant/merchant-tip-payment"
export {
  applyOrderStockTarget,
  buildOrderStockAdjustments,
  getOrderStockAdjustmentForDisplay,
  getProductStockInputError,
  getUnpublishedOrderStockRepublishAdjustment,
  isOrderStockAdjustmentMutationDisabled,
  isPlainStockInput,
  parseProductStockInput,
  shouldShowOrderStockAdjustment,
  type OrderStockAdjustment,
  type OrderStockTargetMode,
  type PendingProductStockDelivery,
  type ProductStockDecision,
} from "./protocol/catalog/product-stock"
export {
  PendingProductStockDeliveryStore,
  ProductStockDecisionStore,
} from "./platform-web/storage/product-stock-store"
export {
  checkpointSignedOrderStockDeliveryWithHeldLock,
  confirmExactPendingStockDelivery,
  settleSignedOrderStockDelivery,
  withMerchantStockLock,
} from "./engine/merchant/product-stock"
export type { MerchantProduct } from "./protocol/catalog/merchant-products"
export { fetchMerchantProducts } from "./engine/merchant/merchant-products"
export {
  deliverQueuedProductListings,
  ensureSignedProductListingsQueued,
  planCurrentProductListingRelayTargets,
  startProductListingDeliveryWorker,
} from "./engine/merchant/merchant-listing-delivery"
export {
  deliverQueuedProductDeletion,
  getPendingProductDeletionJobs,
  productDeletionJobToPublishResult,
  startProductDeletionDeliveryWorker,
} from "./engine/merchant/merchant-deletion-delivery"
export {
  SignedProductDeliveryError,
  applyProductFulfillmentIntentForPublication,
  buildProductRemovalDeletionTargets,
  getProductPreservedFulfillmentFields,
  resolveProductFulfillmentIntentForTarget,
  resolvePublishedProductFulfillmentIntentForTarget,
  type ProductPublicationFulfillmentIntent,
  type ProductSignerRequestProgress,
  type SignedProductWriteBundle,
} from "./protocol/catalog/product-publishing-rules"
export {
  deliverSignedProductWriteBundle,
  getCanonicalProductWriteFingerprint,
  getRelayPublishDiagnosticsError,
  signAndPublishProductWriteBundle,
  type ProductWriteDeliveryResult,
} from "./engine/merchant/product-publishing"
export {
  getRejectedMixedDeletionRecoveryTargets,
  getTerminalRejectedListingRecoveryDTags,
  reconcilePendingProductDeletionRetry,
  type ProductWriteAction,
} from "./protocol/catalog/product-delivery"
export {
  buildLocalProductDeliveryNotice,
  buildLocalProductQueueFailureNotice,
  buildLocalProductRetryNotice,
  buildProductDeliveryNotice,
  buildQueuedProductDeletionNotice,
  formatProductRelayUrls,
  getProductDeliveryNoticeVariant,
  resolveProductWriteDeliveryNotice,
  type ProductDeliveryNotice,
} from "./protocol/catalog/product-delivery-notice"
export {
  assertOrderStockRevisionCurrent,
  captureOrderStockRevision,
  prepareOrderStockUpdate,
} from "./protocol/catalog/order-stock-fulfillment"
export { repairSupersededStagedProductWrite } from "./engine/merchant/product-staged-repair"
export {
  canonicalizeProductShippingCost,
  formatProductAmountInput,
  getProductAmountInputMode,
  isPlainDecimalInput,
  normalizePublishableProductPrice,
  parsePlainDecimalAmount,
  type ProductFulfillmentFormat,
  type ProductShippingPricingMode,
} from "./protocol/pricing/product-price-form"
export {
  SHIPPING_WEIGHT_UNITS,
  displayShippingWeight,
  shippingWeightInputToGrams,
  type ShippingWeightUnit,
} from "./protocol/shipping/shipping-weight-units"
export {
  getShippingWeightUnitPreference,
  saveShippingWeightUnitPreference,
} from "./platform-web/storage/shipping-weight-unit-store"
export { US_LISTING_AREA_STATES } from "./protocol/catalog/us-listing-area-states"
export {
  formatListingPlace,
  type PlaceRow,
} from "./protocol/catalog/listing-area"
export {
  getListingAreaForPublication,
  loadListingPlaces,
  resolveListingArea,
  searchListingPlaces,
} from "./engine/merchant/listing-area"
export {
  buildShippingPolicyFromDraft,
  changeShippingPolicyOrigin,
  createShippingPolicyDraft,
  createShippingRuleDraft,
  getProductShippingMeasurements,
  shippingPolicyToDraft,
  type ShippingPolicyDraft,
  type ShippingTableDraft,
} from "./protocol/shipping/shipping-policy-form"
export {
  isProfileComplete,
  isShippingComplete,
  selectConduitShippingOption,
  serializeShippingConfig,
  shippingOptionToConfig,
  shouldHydrateShippingConfig,
} from "./protocol/checkout/merchant-readiness"
export {
  loadShippingConfig,
  type MerchantSetupReadiness,
} from "./engine/merchant/merchant-readiness"
export {
  getStoredShippingConfigRaw,
  saveShippingConfig,
} from "./platform-web/storage/merchant-readiness-store"
export {
  getProductInboxPublishStep,
  privateInboxSetupAllowsPublish,
} from "./engine/merchant/product-inbox-readiness"
export { getProductPaymentSetupState } from "./protocol/checkout/product-payment-setup"
export {
  buildProductTagCatalog,
  getProductTagSuggestions,
  type ProductTagCatalogEntry,
} from "./protocol/catalog/product-tag-suggestions"
export {
  EMPTY_PROFILE_FORM,
  profileFormToUpdatePayload,
  profileToFormValues,
} from "./protocol/identity/profile-form"
export {
  getIdentityUrl,
  getProductUrl,
  parseMerchantAuthHandoffSearch,
} from "./engine/catalog/market-links"
export {
  MAX_PRODUCT_VARIATION_AXES,
  MAX_PRODUCT_VARIATION_COUNT,
  addProductVariationAxis,
  createEmptyProductVariationForm,
  formatProductVariationImageInput,
  generateProductVariationRows,
  getProductFamilyRevisionKey,
  getProductVariationCartesianCount,
  getProductVariationCombinations,
  getProductVariationFormState,
  getProductVariationMatrix,
  getProductVariationRemovalCount,
  groupProductVariationRecords,
  mergeProductVariationAuthoringState,
  parseProductVariationImageInput,
  reconcileProductVariationDraftResolution,
  reconcileProductVariationForm,
  removeProductVariationAxis,
  setProductVariationCombinationIncluded,
  updateProductVariationAxis,
  updateProductVariationInheritance,
  updateProductVariationMeasurements,
  updateProductVariationOverride,
  type ProductVariationAxis,
  type ProductVariationCombination,
  type ProductVariationFormResult,
} from "./protocol/catalog/product-variation-form"
export { buildProductFamilyChangePlan } from "./engine/merchant/product-editor"
export {
  MAX_PRODUCT_TAG_COUNT,
  MAX_PRODUCT_TAG_LENGTH,
  RECOMMENDED_MAX_PRODUCT_TAG_COUNT,
  RECOMMENDED_MIN_PRODUCT_TAG_COUNT,
  addProductTags,
  buildProductShippingMetadata,
  canSubmitProductForm,
  formatProductTags,
  getProductShippingPricingMode,
  isProductUsingPresetShippingZone,
  parseProductTags,
  prepareProductImages,
  reconcileProductFormFulfillmentResolution,
  reconcileProductFormShippingPreset,
  removeProductTagAtIndex,
  validateProductPublishForm,
  type MerchantProductFormValues,
  type ProductFulfillmentChoice,
  type ProductPublishFormValues,
  type ProductTagEditResult,
} from "./protocol/catalog/product-form"
export {
  getProductDraftStorageKey,
  isProductDraftOwnedBySigner,
  isProductDraftPublishAuthorized,
  type ProductDraftLoadResult,
  type ProductDraftTarget,
  type ProductVariationAuthoringTarget,
} from "./protocol/catalog/product-draft"
export {
  ProductDraftStore,
  clearProductVariationAuthoringState,
  loadProductDraft,
  loadProductVariationAuthoringState,
  saveProductVariationAuthoringState,
} from "./platform-web/storage/product-draft-store"
export {
  MerchantReadinessProvider,
  useMerchantReadinessState,
} from "./react/useMerchantReadinessContext"
export { useNwcConnection } from "./react/useNwcConnection"
export {
  MerchantPaymentAutomationProvider,
  useMerchantPaymentAutomation,
} from "./react/useMerchantPaymentAutomation"

// Database reads the screens still make directly
export { getLocalProductWriteFrontierRow } from "./platform-web/storage-dexie/local-product-write-frontier-repository"
export { getLocalProductWriteIntentRow } from "./platform-web/storage-dexie/local-product-write-intent-repository"
export {
  bulkGetMerchantInventoryProductRows,
  getMerchantInventoryProductRow,
  getOwnMerchantInventoryAcceptedOrderRow,
} from "./platform-web/storage-dexie/merchant-inventory-default-database"
export { getOrderLifecycleRow } from "./platform-web/storage-dexie/order-lifecycle"
export { loadReceivedOrSentOrderMessageRows } from "./platform-web/storage-dexie/order-message-repository"
export { getPaymentAttemptRow } from "./platform-web/storage-dexie/payment-attempt-repository"
export {
  getProductListingOutboxRow,
  loadMerchantProductListingOutboxRows,
} from "./platform-web/storage-dexie/product-listing-outbox-repository"
