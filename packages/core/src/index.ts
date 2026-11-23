// The public surface of @conduit/core: exactly the names the apps and
// packages/ui import, each from the file that declares it. Tests and scripts
// that need more import ./internal, which exports everything.

// protocol: pure rules and types
export {
  type CartHudCheckoutCapability,
  isCartHudPreparationEnabled,
  reconcileCartHudMerchant,
} from "./protocol/cart/cart-hud"
export {
  type CartAvailabilityReadDecision,
  type CartItem,
  type CartProductAvailability,
  type CartPurchaseGroup,
  cartItemsMatchCurrentProducts,
  getCartCommerceFingerprint,
  getCartCostSummary,
  getCartFulfillmentLane,
  getCartItemFulfillmentType,
  getCartItemKey,
  getCartItemStockEvidenceForAvailability,
  getCartItemStockForAvailability,
  getCartProductAvailability,
  getCartPublicZapPolicy,
  getCartPurchaseReference,
  getProductAddAvailability,
  groupCartPurchases,
  isCartAvailabilityReadComplete,
  isCartProductAvailabilityBlocking,
  selectCartLine,
} from "./protocol/cart/cart-model"
export {
  CART_READINESS_LEASE_MS,
  CART_READINESS_MAX_CONCURRENT_READS,
  LNURL_METADATA_LEASE_MS,
  LNURL_PREFLIGHT_TIMEOUT_MS,
  type MerchantCartReadinessState,
  type MerchantCheckoutCapability,
  type MerchantLnurlPreflight,
  deriveMerchantCartReadinessState,
  deriveMerchantCheckoutCapability,
} from "./protocol/cart/cart-readiness"
export { type CartPurchaseClaim } from "./protocol/cart/cart-repository-rules"
export {
  type MarketBrowseSearch,
  type MarketBrowseSortOption,
  type MarketProductCardView,
  type MerchantIdentityView,
  getBrowseSearchKey,
  getProductShippingPresetEligibility,
  isPriceSort,
  mergeProductSearchResults,
  sortStoreFacetOptionsByRecentPublisher,
} from "./protocol/catalog/browse-model"
export {
  type PerspectiveAuthorSource,
  type ProductCatalogSourceMode,
  resolvePerspectiveAuthorPubkeys,
} from "./protocol/catalog/catalog-perspective-authors"
export {
  MERCHANT_PAGE_SIZE,
  getBrowseBackgroundHydrationPubkeys,
  getPagedMerchantPubkeys,
  splitMerchantHydrationTargets,
} from "./protocol/catalog/client-hydration"
export {
  type CommerceReadPolicy,
  type ProductAvailabilityIssue,
} from "./protocol/catalog/commerce-read-model"
export {
  type PlaceRow,
  formatListingPlace,
} from "./protocol/catalog/listing-area"
export {
  type ListingAvailabilityEvaluation,
  evaluateListingAvailability,
  getListingAvailabilityDisplay,
  isListingMarketVisible,
} from "./protocol/catalog/listing-availability"
export { type MerchantProduct } from "./protocol/catalog/merchant-products"
export {
  type Product,
  type ProductDeletionDeliveryJob,
  type ProductImage,
  type ProductListingDeliveryJob,
} from "./protocol/catalog/model"
export {
  assertOrderStockRevisionCurrent,
  captureOrderStockRevision,
  prepareOrderStockUpdate,
} from "./protocol/catalog/order-stock-fulfillment"
export {
  getCatalogAuthorKey,
  getCatalogAuthorPubkeys,
  retainedFollowSnapshotSupersedesLive,
} from "./protocol/catalog/product-catalog-read"
export {
  type ProductWriteAction,
  getRejectedMixedDeletionRecoveryTargets,
  getTerminalRejectedListingRecoveryDTags,
  reconcilePendingProductDeletionRetry,
} from "./protocol/catalog/product-delivery"
export {
  type ProductDraftLoadResult,
  type ProductDraftTarget,
  type ProductVariationAuthoringTarget,
  getProductDraftStorageKey,
  isProductDraftOwnedBySigner,
  isProductDraftPublishAuthorized,
} from "./protocol/catalog/product-draft"
export {
  MAX_PRODUCT_IMAGE_CANDIDATES,
  getProductImageCandidates,
  normalizeProductJsonDisplaySummary,
} from "./protocol/catalog/product-event"
export {
  type FacetOption,
  filterProductsByFacets,
  getCategoryFacetOptions,
  getCategorySuggestionOptions,
  getStoreFacetOptions,
  normalizeFacetValues,
} from "./protocol/catalog/product-facets"
export {
  type PreparedProductFamily,
  type ProductFamilyInventorySummary,
  prepareProductCatalog,
} from "./protocol/catalog/product-family"
export { diversifyMerchantProductOrder } from "./protocol/catalog/product-feed-diversity"
export {
  MAX_PRODUCT_TAG_COUNT,
  MAX_PRODUCT_TAG_LENGTH,
  type MerchantProductFormValues,
  type ProductFulfillmentChoice,
  type ProductPublishFormValues,
  type ProductTagEditResult,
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
} from "./protocol/catalog/product-form"
export {
  type ProductImageUploadController,
  ProductImageUploadError,
  type ProductImageUploadPhase,
  type ProductImageUploadTarget,
  getProductImageUploadErrorMessage,
} from "./protocol/catalog/product-image-plan"
export {
  getProductListingDeliveryJobId,
  hasCommonAcknowledgedRelay,
} from "./protocol/catalog/product-listing-delivery-family"
export { isProductListingEventReplayEligible } from "./protocol/catalog/product-listing-delivery-job"
export {
  type ProductPublicationFulfillmentIntent,
  type ProductSignerRequestProgress,
  SignedProductDeliveryError,
  type SignedProductWriteBundle,
  buildProductRemovalDeletionTargets,
  getProductPreservedFulfillmentFields,
} from "./protocol/catalog/product-publishing-rules"
export {
  type ProductSchema,
  type ProductZapMessagePolicy,
  productSchema,
} from "./protocol/catalog/product-schema"
export { type CommerceProductRecord } from "./protocol/catalog/product-selection"
export {
  type OrderStockAdjustment,
  type OrderStockTargetMode,
  type PendingProductStockDelivery,
  type ProductStockDecision,
  applyOrderStockTarget,
  buildOrderStockAdjustments,
  getOrderStockAdjustmentForDisplay,
  getProductStockInputError,
  getUnpublishedOrderStockRepublishAdjustment,
  isOrderStockAdjustmentMutationDisabled,
  isPlainStockInput,
  parseProductStockInput,
  shouldShowOrderStockAdjustment,
} from "./protocol/catalog/product-stock"
export {
  type ProductTagCatalogEntry,
  buildProductTagCatalog,
  getProductTagSuggestions,
} from "./protocol/catalog/product-tag-suggestions"
export {
  MAX_PRODUCT_VARIATION_AXES,
  MAX_PRODUCT_VARIATION_COUNT,
  type ProductVariationAxis,
  type ProductVariationCombination,
  type ProductVariationFormResult,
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
} from "./protocol/catalog/product-variation-form"
export {
  hasAuthoritativeQuerySnapshot,
  selectProgressiveProductFrontier,
} from "./protocol/catalog/progressive-product-frontier"
export {
  MARKET_SEARCH_QUERY_POLICY,
  MARKET_SEARCH_SETTLE_MS,
  isRemoteMarketSearchEligible,
} from "./protocol/catalog/search-policy"
export {
  type SellerEligibilityState,
  excludeDiscoveredSellers,
  filterSellersByName,
  getSellerEligibilityState,
  groupDiscoveredSellers,
} from "./protocol/catalog/seller-directory"
export { US_LISTING_AREA_STATES } from "./protocol/catalog/us-listing-area-states"
export {
  type MarketProductFamily,
  cartItemInputFromProductSelection,
  getDefaultProductSelection,
  getProductSelectionForAxisValue,
  getProductSelectionImages,
} from "./protocol/catalog/variation-selection"
export { type CheckoutAuthorizationResult } from "./protocol/checkout/checkout-authorization"
export {
  type CheckoutImportError,
  type CheckoutImportPreparation,
} from "./protocol/checkout/checkout-intent-import"
export {
  doesCartMatchOrderAttempt,
  hasCheckoutPaymentProgress,
  requiresAcceptedOrderPaymentContinuation,
} from "./protocol/checkout/checkout-order-attempt"
export {
  type CheckoutZapMode,
  buildCheckoutPricingIntent,
  buildDefaultZapContent,
  getCheckoutPublicZapSigner,
  getCheckoutShippingCost,
  getCheckoutZapVisibility,
  getLnurlReadyForCheckoutPayment,
  isCheckoutPublicZapMode,
  isPublicZapContentEditable,
} from "./protocol/checkout/checkout-payment"
export {
  type CheckoutPaymentTargetOption,
  getCheckoutOrderPaymentTarget,
  getCheckoutPaymentTargetValue,
} from "./protocol/checkout/checkout-payment-target"
export {
  DEFAULT_CHECKOUT_SHIPPING,
  getIdentityBoundShippingPreset,
  getShippingFormFromPreset,
} from "./protocol/checkout/checkout-session"
export {
  type ShippingCheckoutState,
  type ShippingFieldKey,
  type ShippingFormState,
  type ShippingValidationError,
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
} from "./protocol/checkout/checkout-validation"
export {
  type HudZapAuthorization,
  getHudZapAuthorizationBindingMismatch,
  getHudZapAuthorizationRejection,
} from "./protocol/checkout/hud-zap-intent"
export {
  convertCommerceAmountToSats,
  decodeLightningInvoiceAmount,
  decodeLightningInvoiceMetadata,
  getLightningInvoiceNetwork,
  isLightningPaymentPreimageForInvoice,
  isValidLud16Address,
  normalizeLightningInvoice,
} from "./protocol/checkout/lightning-invoice"
export {
  type MerchantPaymentReadiness,
  getMerchantPaymentLud16,
  getMerchantPaymentProfileState,
  getMerchantPaymentReadiness,
} from "./protocol/checkout/merchant-payment-readiness"
export {
  isProfileComplete,
  isShippingComplete,
  selectConduitShippingOption,
  serializeShippingConfig,
  shippingOptionToConfig,
  shouldHydrateShippingConfig,
} from "./protocol/checkout/merchant-readiness"
export {
  type OrderLifecycle,
  type OrderLifecycleItem,
  type OrderPaymentTarget,
} from "./protocol/checkout/model"
export {
  ORDER_PAYMENT_INTERRUPTED_BEFORE_WALLET_ERROR,
  getOrderPublicZapSigner,
} from "./protocol/checkout/order-lifecycle-rules"
export { type OrderPaymentAddressUpdate } from "./protocol/checkout/order-payment-address"
export { getNextOrderPaymentLeaseExpiry } from "./protocol/checkout/order-payment-recovery"
export { canObserveOrderPublicZapReceipt } from "./protocol/checkout/order-payment-rules"
export { type CheckoutPaymentTarget } from "./protocol/checkout/payment-rails"
export { getProductPaymentSetupState } from "./protocol/checkout/product-payment-setup"
export {
  PROJECT_TIP_AMOUNTS_SATS,
  PROJECT_TIP_MESSAGE,
  PROJECT_TIP_MIN_SATS,
  validateProjectTipAmount,
} from "./protocol/checkout/project-tip-authorization"
export { type WalletPaymentConstraint } from "./protocol/checkout/wallet-readiness"
export {
  ACCOUNT_SUGGESTION_LIMIT,
  limitAccountMatches,
} from "./protocol/identity/account-search"
export {
  CONTACT_LIST_WRITES_AVAILABLE,
  extractFollowPubkeys,
} from "./protocol/identity/follow-list"
export {
  type MediaServerDraftActionResult,
  type MediaServerPreferencesView,
} from "./protocol/identity/media-server-list"
export { type Profile } from "./protocol/identity/model"
export { parseNip05Identifier } from "./protocol/identity/nip05"
export {
  EMPTY_PROFILE_FORM,
  profileFormToUpdatePayload,
  profileToFormValues,
} from "./protocol/identity/profile-form"
export {
  getProfilePaymentAddress,
  hasFreshProfilePaymentAddress,
  mergeRicherProfiles,
  sanitizeProfileMedia,
} from "./protocol/identity/profile-frontier"
export {
  buildProfileDetailsUpdatePayload,
  reconcileProfileFormDraft,
} from "./protocol/identity/profile-payload"
export { resolveProfileReference } from "./protocol/identity/profile-refs"
export {
  PROFILE_FIELD_MAX_LENGTHS,
  type ProfileFormValues,
} from "./protocol/identity/profile-schema"
export {
  PROFILE_SEARCH_MIN_QUERY_LENGTH,
  type ProfileSearchMatch,
} from "./protocol/identity/profile-search-ranking"
export { getShopperPreferencesSaveBlockers } from "./protocol/identity/shopper-preferences-validation"
export {
  DEFAULT_SHOPPER_PRESETS,
  SHOPPER_PAYMENT_RAILS,
  SHOPPER_PRESET_PASSWORD_MAX_BYTES,
  type ShopperPaymentRail,
  type ShopperPresetsValue,
  type ShopperShippingPreset,
  getShopperPresetPasswordError,
  shopperShippingPresetSchema,
} from "./protocol/identity/shopper-presets"
export {
  type ShopperTrustEvidence,
  type ShopperTrustSignal,
  type ShopperTrustSignalState,
} from "./protocol/identity/shopper-trust"
export {
  type StorefrontFollowSaveState,
  createStorefrontFollowState,
  deriveStorefrontFollowControl,
  isStorefrontFollowScopeEqual,
  storefrontFollowReducer,
} from "./protocol/identity/storefront-follow-state"
export { type ConduitBrowserLocation } from "./protocol/kernel/app-links"
export { getClientErrorMessage } from "./protocol/kernel/client-error"
export {
  formatNpub,
  formatPubkey,
  getProfileDisplayLabel,
  getProfileName,
  normalizeSafeHttpUrl,
  pubkeyToNpub,
} from "./protocol/kernel/format"
export { EVENT_KINDS } from "./protocol/kernel/kinds"
export { normalizePubkey } from "./protocol/kernel/pubkey"
export { type SignedPublicNostrEvent } from "./protocol/kernel/signed-event"
export {
  type DecodedCommerceMessage,
  commerceMessageSearchText,
} from "./protocol/messaging/commerce-message-codec"
export { getConversationMessageDisplayContent } from "./protocol/messaging/conversation-message-display"
export { matchesConversationSearch } from "./protocol/messaging/conversation-search"
export { type DirectConversationSummary } from "./protocol/messaging/direct-conversation"
export { type PrivateMessageEvent } from "./protocol/messaging/model"
export { downloadAndDecryptPrivateFile } from "./protocol/messaging/private-file-message"
export { type ParsedDirectMessage } from "./protocol/messaging/private-message"
export { PrivateMessageRelayReadinessError } from "./protocol/messaging/private-message-delivery"
export {
  type AccountNetworkSettingsOperationPhase,
  type PreparedAccountNetworkSettingsChange,
} from "./protocol/network/account-network-settings-view"
export { normalizePublicMediaUrl } from "./protocol/network/network-target-safety"
export { mergeRelayHintsByPubkey } from "./protocol/network/relay-hint-merge"
export {
  normalizePublicRelayHints,
  tryNormalizeRelayUrl,
} from "./protocol/network/relay-url"
export {
  canClaimPriorExpiredInvoiceReport,
  deriveBuyerOrderActions,
  getPersistedRetryTarget,
  getRetryZapMode,
  isGeneralPaymentRetryEligible,
  isPriorExpiredInvoiceReportable,
  isRenewableInvoiceUnchanged,
} from "./protocol/orders/buyer-order-actions"
export {
  type BuyerConversation,
  mergeBuyerOrderConversations,
} from "./protocol/orders/buyer-order-conversations"
export { type MerchantInvoiceActionSource } from "./protocol/orders/merchant-invoice-rules"
export { matchesMerchantOrderAcceptance } from "./protocol/orders/merchant-order-acceptance"
export {
  type MerchantPaymentConfirmationTarget,
  buildMerchantOrderActionView,
  captureMerchantPaymentConfirmationTarget,
  isMerchantOrderActionSurfacePending,
  resolveMerchantPaymentConfirmationSelection,
} from "./protocol/orders/merchant-order-action-view"
export { type MerchantOrderDelivery } from "./protocol/orders/merchant-order-delivery"
export {
  type MerchantOrderCommunication,
  type MerchantOrderSort,
  type OrderPhaseTab,
  type OrderQueueTab,
  canMerchantIssueOrderInvoice,
  getMerchantConversationCommunication,
  getMerchantConversationPhase,
  getMerchantConversationQueue,
  getMerchantConversationState,
  getMerchantOrderFulfillment,
  getMerchantOrderPlacedAt,
  getMerchantOrderSelection,
  getMerchantOrderSummary,
  isMerchantConversationActiveFulfillment,
  isMerchantGuestOrder,
  sortMerchantConversations,
} from "./protocol/orders/merchant-order-phase"
export {
  type OrderAddressValidity,
  type OrderGuestContact,
  type OrderShippingZoneEligibility,
} from "./protocol/orders/model"
export {
  findOrderConversation,
  getOrderConversationId,
} from "./protocol/orders/order-conversation"
export {
  type OrderAmountFormatter,
  formatProductReference,
  getConversationPreview,
} from "./protocol/orders/order-conversation-display"
export { type MerchantConversationSummary } from "./protocol/orders/order-conversation-summary"
export {
  type ParsedOrderMessage,
  isPaymentProofEvidenceMessage,
  serializeOrderRumorContent,
} from "./protocol/orders/order-message"
export { type MerchantPaymentConfirmationInput } from "./protocol/orders/order-payment-release"
export {
  getDeliveryNotice,
  shouldPreserveCheckoutOrderAttempt,
} from "./protocol/orders/order-publish-rules"
export {
  type KnownOrderStatus,
  type ShippingAddressSchema,
  orderSchema,
} from "./protocol/orders/order-schema"
export {
  type MerchantOrderAction,
  type MerchantOrderReopenTransition,
  type MerchantOrderState,
  type OrderStatusDisplay,
  buildOrderStatusTimeline,
  getMerchantOrderActions,
  getMerchantOrderReopenTransition,
  getOrderStatusDisplay,
  getPaymentEvidenceLabel,
  isMerchantOrderAccepted,
  isMerchantOrderPaid,
} from "./protocol/orders/order-status"
export {
  type OrderSummary,
  isExternalPaymentReportMessage,
} from "./protocol/orders/order-summary"
export {
  type OrderHeaderStatus,
  type OrderViewModel,
  canClaimManualInvoiceReport,
  deriveManualInvoiceAccess,
  deriveOrderHeaderStatus,
  getOrderFilterPhase,
  isBuyerOrderPaid,
  isCompletedMerchantStatus,
} from "./protocol/orders/order-view"
export { prepareShippingUpdate } from "./protocol/orders/shipping-update"
export {
  type BtcUsdRateQuote,
  type CardPriceLabel,
  type CommercePriceLike,
  type CommercePriceSortDirection,
  DEFAULT_PRICING_RATE_MAX_AGE_MS,
  DEFAULT_PRODUCT_PRICE_CURRENCY,
  type PricingRateInput,
  SUPPORTED_PRODUCT_PRICE_CURRENCIES,
  SUPPORTED_SHOPPER_DISPLAY_CURRENCIES,
  type ShopperDisplayCurrency,
  type ShopperPriceDisplay,
  type ShopperPriceDisplayOptions,
  type ShopperPricePreference,
  canonicalizeProductPrice,
  compareCommercePrices,
  formatApproxUsdFromSats,
  formatBitcoinBaseUnits,
  getComparablePriceValue,
  getCurrencyAmountStep,
  getProductCardPriceDisplay,
  getProductPriceDisplay,
  getShopperCardPriceDisplay,
  getShopperSatsDisplay,
  isPricingRateQuoteFresh,
  isSatsLikeCurrency,
  isUsdCurrencyCode,
  normalizeCommercePrice,
  normalizeCurrencyAmount,
  normalizeCurrencyCode,
} from "./protocol/pricing/index"
export {
  type ProductFulfillmentFormat,
  type ProductShippingPricingMode,
  canonicalizeProductShippingCost,
  formatProductAmountInput,
  getProductAmountInputMode,
  isPlainDecimalInput,
  normalizePublishableProductPrice,
  parsePlainDecimalAmount,
} from "./protocol/pricing/product-price-form"
export {
  type AddressValidityResult,
  validateAddressConsistency,
} from "./protocol/shipping/address-validation"
export {
  getCartShippingDestinationEligibility,
  getCartShippingOptionCoordinates,
  getCartShippingOptionsAvailable,
  hasPhysicalItemsMissingShippingZone,
  prepareCartFulfillment,
} from "./protocol/shipping/cart-shipping-options"
export {
  type CountryOption,
  SHIPPING_COUNTRIES,
} from "./protocol/shipping/countries"
export {
  type MerchantShippingReadResult,
  type MerchantShippingRevision,
  type MerchantShippingSettings,
} from "./protocol/shipping/merchant-shipping-settings"
export {
  compileProductFulfillmentIntent,
  getShippingOptionAddress,
  type ShippingConfig,
  type ShippingCountryConfig,
} from "./protocol/shipping/shipping-option"
export {
  type ShippingPolicyDraft,
  type ShippingTableDraft,
  buildShippingPolicyFromDraft,
  changeShippingPolicyOrigin,
  createShippingPolicyDraft,
  createShippingRuleDraft,
  getProductShippingMeasurements,
  shippingPolicyToDraft,
} from "./protocol/shipping/shipping-policy-form"
export {
  type ShippingPolicy,
  getMerchantShippingPolicyCoordinate,
  shippingMinorUnitsToAmount,
  shippingMoneyToMinorUnits,
} from "./protocol/shipping/shipping-policy-model"
export {
  getShippingDimensionWarnings,
  previewShippingPolicy,
} from "./protocol/shipping/shipping-policy-quote"
export {
  SHIPPING_WEIGHT_UNITS,
  type ShippingWeightUnit,
  displayShippingWeight,
  shippingWeightInputToGrams,
} from "./protocol/shipping/shipping-weight-units"

// engine: workflows
export {
  peekRetainedOwnFollowListSnapshot,
  publishContactListUpdate,
  readRetainedOwnFollowListSnapshot,
} from "./engine/account/follows"
export {
  type AccountNetworkFrontierView,
  type AccountNetworkRelayConfiguredUse,
  type AccountNetworkRelayRowView,
  type AccountNetworkRole,
  areAccountNetworkRelayRowsReorderEquivalent,
  isAccountNetworkRelayCommerceRelevant,
  isAccountNetworkRelayRowOrderEligible,
  orderAccountNetworkRelayRows,
} from "./engine/account/network-settings-view"
export { type ProfileSearchResult } from "./engine/account/profile-search"
export { clearProtectedReadAuthenticationSuppression } from "./engine/account/protected-read-authorization"
export {
  baselineRolesFromRows,
  desiredRolesFromRows,
  hasUnpublishedRelayRoleChanges,
  reconcileRelaySettingsDraftRows,
} from "./engine/account/relay-settings-draft"
export { getAccountSigner } from "./engine/account/session-signer"
export {
  buildMarketProductShareUrl,
  inferConduitAppOrigin,
} from "./engine/catalog/app-links"
export {
  type CommerceQueryMeta,
  type CommerceResult,
  type FollowListResult,
  __setCommerceTestOverrides,
  cacheOrderMessageRumor,
  getCachedMarketplaceProducts,
  getCachedMerchantConversationList,
  getCachedMerchantStorefront,
  getCachedProductDetail,
  getFollowPubkeys,
  getMarketplaceProducts,
  getMarketplaceProductsProgressive,
  getMerchantConversationList,
  getMerchantStorefront,
  getProductDetail,
  getProductsByIds,
  getProfiles,
  isCommerceReadIncomplete,
  markDirectMessageConversationRead,
  reconcileProductRecordsWithDeletions,
} from "./engine/catalog/commerce"
export {
  getIdentityUrl,
  getProductUrl,
  parseMerchantAuthHandoffSearch,
} from "./engine/catalog/market-links"
export {
  getLocalProductDeletionSnapshot,
  subscribeLocalProductDeletionChanges,
} from "./engine/catalog/product-cache"
export { getShippingOptionsByCoordinates } from "./engine/catalog/shipping"
export {
  getListingAreaForPublication,
  loadListingPlaces,
  resolveListingArea,
  searchListingPlaces,
} from "./engine/merchant/listing-area"
export {
  deliverQueuedProductDeletion,
  getPendingProductDeletionJobs,
  productDeletionJobToPublishResult,
  startProductDeletionDeliveryWorker,
} from "./engine/merchant/merchant-deletion-delivery"
export {
  type MerchantInvoiceSelection,
  createDefaultMerchantInvoiceModule,
} from "./engine/merchant/merchant-invoice"
export {
  deliverQueuedProductListings,
  ensureSignedProductListingsQueued,
  planCurrentProductListingRelayTargets,
  startProductListingDeliveryWorker,
} from "./engine/merchant/merchant-listing-delivery"
export {
  acceptMerchantOrder,
  readMerchantAcceptedOrder,
  resumeMerchantOrderAcceptancePublication,
} from "./engine/merchant/merchant-order-acceptance"
export { runExclusiveOrderAction } from "./engine/merchant/merchant-order-action"
export {
  type PublishMerchantOrderMessageResult,
  publishMerchantOrderMessage,
} from "./engine/merchant/merchant-order-publish"
export { fetchMerchantProducts } from "./engine/merchant/merchant-products"
export {
  type MerchantSetupReadiness,
  loadShippingConfig,
} from "./engine/merchant/merchant-readiness"
export {
  fetchMerchantShippingSettings,
  publishMerchantShippingSettings,
} from "./engine/merchant/merchant-shipping-settings"
export { classifyMerchantTipPaymentError } from "./engine/merchant/merchant-tip-payment"
export { confirmMerchantPayment } from "./engine/merchant/order-payment-release"
export { getProductDeletionDelivery } from "./engine/merchant/product-deletion-delivery"
export { buildProductFamilyChangePlan } from "./engine/merchant/product-editor"
export {
  getProductInboxPublishStep,
  privateInboxSetupAllowsPublish,
} from "./engine/merchant/product-inbox-readiness"
export {
  getProductListingDelivery,
  getRejectedProductListingDeliveries,
  getStagedProductListingDeliveries,
  prepareProductListingDeliveryJob,
} from "./engine/merchant/product-listing-delivery"
export {
  type ProductWriteDeliveryResult,
  deliverSignedProductWriteBundle,
  getRelayPublishDiagnosticsError,
  signAndPublishProductWriteBundle,
} from "./engine/merchant/product-publishing"
export { repairSupersededStagedProductWrite } from "./engine/merchant/product-staged-repair"
export {
  checkpointSignedOrderStockDeliveryWithHeldLock,
  confirmExactPendingStockDelivery,
  settleSignedOrderStockDelivery,
  withMerchantStockLock,
} from "./engine/merchant/product-stock"
export {
  type ShippingPolicyRevision,
  fetchMerchantShippingPolicy,
  publishMerchantShippingPolicy,
  withdrawMerchantShippingPolicy,
} from "./engine/merchant/shipping-policy"
export {
  type CommerceInboxSnapshot,
  getCommerceInbox,
} from "./engine/messaging/commerce-inbox"
export {
  type AccountInboxSendResult,
  createAcceptedInboxSendCheckpoint,
  sendAccountInboxRumor,
} from "./engine/messaging/inbox-send"
export { publishPrivateMessage } from "./engine/messaging/private-message-delivery"
export {
  createParticipantMessageRumor,
  createPrivateMessageRumor,
  createValidatedOrderRouteScope,
} from "./engine/messaging/private-message-primitives"
export {
  appendConduitClientTag,
  getConduitNip89AppDefinition,
  getConduitNip89HandlerAddress,
} from "./engine/runtime/nip89-app-identity"
export {
  type StagedOrderLifecycleInput,
  resumePendingOrderRelayDeliveries,
  retryOrderRelayDelivery,
} from "./engine/runtime/order-relay-delivery"
export {
  type ProtectedReadPresentationState,
  deriveProtectedReadPresentationState,
  prepareProtectedReadRefreshState,
  selectProtectedReadRows,
} from "./engine/runtime/protected-read-state"
export { type PublishWithPlannerResult } from "./engine/runtime/relay-publish"
export { getCommerceReadRelayUrls } from "./engine/runtime/relay-settings"
export {
  getGlobalProductSearchQueryKey,
  isMarketBrowseRefreshStale,
  refreshMarketBrowseData,
} from "./engine/shop/browse-model"
export { getCartAvailabilityReadDecision } from "./engine/shop/cart-availability-read"
export { createBoundedLimiter } from "./engine/shop/cart-readiness"
export { authorizeCurrentCheckoutItems } from "./engine/shop/checkout-authorization"
export { prepareCheckoutIntent } from "./engine/shop/checkout-intent-import"
export { captureCheckoutIntentFragment } from "./engine/shop/checkout-intent-stage"
export { findCheckoutOrderRecovery } from "./engine/shop/checkout-order-attempt"
export {
  buildZapRequestContent,
  getCheckoutZapTargetAddress,
} from "./engine/shop/checkout-payment"
export {
  getCheckoutPaymentTargetOptions,
  resolveCheckoutPaymentTarget,
} from "./engine/shop/checkout-payment-target"
export {
  bindCheckoutReferral,
  getCheckoutReferralClaim,
} from "./engine/shop/checkout-referral"
export {
  initializeCheckoutShippingSession,
  readCheckoutShippingCapabilityInitialization,
} from "./engine/shop/checkout-session"
export { getProductSourceRelayHintsByPubkey } from "./engine/shop/client-hydration"
export {
  type GuestOrderSigningIdentity,
  createSessionGuestOrderSigningIdentity,
  getSessionGuestOrderSigningIdentity,
  isCurrentGuestOrderSigningIdentity,
} from "./engine/shop/guest-order-identity"
export { prepareGuestProjectTip } from "./engine/shop/guest-project-tip"
export {
  armHudZapIntent,
  consumeHudZapIntent,
} from "./engine/shop/hud-zap-intent"
export { checkOrderPaymentAddressUpdate } from "./engine/shop/order-payment-address"
export { reconcileOrderPaymentForDisplay } from "./engine/shop/order-payment-recovery"
export { runOrderRetryPayment } from "./engine/shop/order-payment-retry"
export {
  type OrderPaymentContext,
  getOrderPaymentState,
  isMerchantInvoicePaymentActionBound,
  isOrderPaymentRunning,
  observeOrderPublicZapReceipt,
  prepareMerchantInvoicePaymentAction,
  resendOrderProof,
  runOrderPayment,
  runOrderPaymentWithRenewedInvoice,
  runOrderPrivateFallback,
  submitExternalPaymentProof,
  subscribeOrderPayment,
  validateMerchantInvoicePaymentAction,
} from "./engine/shop/order-payment-service"
export {
  type BuyerOrderSigningIdentity,
  publishBuyerOrderMessage,
} from "./engine/shop/order-publish"
export {
  type BuyerOrderRow,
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
} from "./engine/shop/order-tracking/index"
export {
  type ProductCatalogReadInput,
  getDefaultCatalogSource,
  getProductCatalogQueryKey,
  getProductCatalogReadScope,
  isPerspectiveMarketplaceRead,
  isProductDiscoveryReadIncomplete,
  refreshProductCatalogSources,
} from "./engine/shop/product-catalog-read"
export {
  type PreparedProjectTip,
  prepareProjectTip,
} from "./engine/shop/project-tip"
export {
  type PublicReadScope,
  getPublicFeedReadScopeKey,
} from "./engine/shop/public-feed-read-scope"
export {
  isSellerCatalogEvidenceIncomplete,
  isSellerDirectoryUnavailable,
} from "./engine/shop/seller-directory"
export { fetchStoreProducts } from "./engine/shop/store-products"
export { getProductSelection } from "./engine/shop/variation-selection"
export {
  type WalletDescriptor,
  type WalletNetwork,
  getWalletDisplayLabels,
  getWalletNetworkFromLightningConfig,
  resolveWalletPaymentInstance,
} from "./engine/wallet/index"
export {
  getCashAppLightningUrl,
  getLightningNetworkMismatchMessage,
  isInvoiceCompatibleWithCurrentNetwork,
  validateLightningInvoiceForPayment,
} from "./engine/wallet/lightning-network"
export {
  getNwcPaymentReadiness,
  marketWalletPaymentCoordinator,
} from "./engine/wallet/wallet-payment-coordinator"
export { getKnownWalletPaymentConstraint } from "./engine/wallet/wallet-readiness"

// platform-web: browser storage, relays, signers
export {
  getBtcUsdRateQueryKey,
  getConfiguredPricingRateQuote,
} from "./platform-web/rates/btc-usd-rate"
export { fetchSignedEventsFanoutDetailed } from "./platform-web/relay/relay-reader"
export { refreshRelaySessionSettings } from "./platform-web/relay/relay-session"
export { clearLocalKeyClipboard } from "./platform-web/signers/local-key-clipboard"
export {
  AMBER_INSTALL_URL,
  type SignerEnvironmentInput,
  type SignerPlatform,
  androidSignerConnectUrl,
  claveConnectUrl,
  getSignerPlatform,
} from "./platform-web/signers/signer-platform"
export {
  pruneCommerceCaches,
  pruneShopperTrustSnapshots,
} from "./platform-web/storage-dexie/cache-maintenance"
export { subscribeToProductCacheChanges } from "./platform-web/storage-dexie/database"
export { deleteRetiredBrowserDatabases } from "./platform-web/storage-dexie/retired-databases"
export { readCurrentProductWriteRevision } from "./platform-web/storage-dexie/local-product-coordinate-lock"
export {
  type LocalProductStockRecovery,
  confirmLocalProductStockRecovery,
  getLocalProductStockRecoveryForOrder,
  settleLocalProductStockRecovery,
} from "./platform-web/storage-dexie/local-product-stock"
export { commitLocalProductWrite } from "./platform-web/storage-dexie/local-product-write"
export { getLocalProductWriteFrontierRow } from "./platform-web/storage-dexie/local-product-write-frontier-repository"
export { getLocalProductWriteIntentRow } from "./platform-web/storage-dexie/local-product-write-intent-repository"
export {
  bulkGetMerchantInventoryProductRows,
  getMerchantInventoryProductRow,
  getOwnMerchantInventoryAcceptedOrderRow,
} from "./platform-web/storage-dexie/merchant-inventory-default-database"
export {
  getOrderLifecycle,
  getOrderLifecycleRow,
  listOrderLifecycles,
  patchOrderLifecycle,
  pruneExpiredGuestOrderData,
  replaceOrderPaymentTarget,
} from "./platform-web/storage-dexie/order-lifecycle"
export { loadReceivedOrSentOrderMessageRows } from "./platform-web/storage-dexie/order-message-repository"
export { getPaymentAttemptRow } from "./platform-web/storage-dexie/payment-attempt-repository"
export {
  getProductListingOutboxRow,
  loadMerchantProductListingOutboxRows,
} from "./platform-web/storage-dexie/product-listing-outbox-repository"
export { getCartRepositorySnapshot } from "./platform-web/storage-dexie/shopping-cart-repository"
export { readAuthSession } from "./platform-web/storage/auth-session-store"
export {
  clearStagedCheckoutIntent,
  getStagedCheckoutIntent,
} from "./platform-web/storage/checkout-intent-stage-store"
export {
  forgetCheckoutOrderAttempt,
  listCheckoutOrderAttemptIds,
} from "./platform-web/storage/checkout-order-attempt-store"
export { checkoutReferralSessionFence } from "./platform-web/storage/checkout-referral-session-store"
export { clearCheckoutReferral } from "./platform-web/storage/checkout-referral-store"
export {
  clearCheckoutShippingSession,
  pruneExpiredCheckoutShippingSession,
  writeCheckoutShippingSession,
} from "./platform-web/storage/checkout-session-store"
export {
  clearSessionGuestOrderSigningIdentity,
  listSessionGuestOrderIds,
  pruneExpiredSessionGuestOrderSigningIdentities,
} from "./platform-web/storage/guest-order-identity-store"
export {
  getStoredShippingConfigRaw,
  saveShippingConfig,
} from "./platform-web/storage/merchant-readiness-store"
export {
  ProductDraftStore,
  clearProductVariationAuthoringState,
  loadProductDraft,
  loadProductVariationAuthoringState,
  saveProductVariationAuthoringState,
} from "./platform-web/storage/product-draft-store"
export {
  PendingProductStockDeliveryStore,
  ProductStockDecisionStore,
} from "./platform-web/storage/product-stock-store"
export {
  getShippingWeightUnitPreference,
  saveShippingWeightUnitPreference,
} from "./platform-web/storage/shipping-weight-unit-store"
export { type ShopperPresetsUnlockPolicy } from "./platform-web/storage/shopper-presets-store"

// wallets
export {
  fetchLnurlPayMetadata,
  fetchLnurlPayMetadataFromUrl,
} from "./wallets/lightning-address/lnurl"
export {
  type NwcConnection,
  type NwcGetInfoResult,
  nwcGetInfo,
  nwcPayInvoice,
} from "./wallets/nwc/nwc"
export { hasWebLN } from "./wallets/webln/webln"

// react: hooks and providers
export {
  type AuthContextValue,
  AuthProvider,
  useAuth,
} from "./react/AuthContext"
export {
  ConduitSessionProvider,
  useConduitSession,
} from "./react/ConduitSessionContext"
export { createProgressiveCatalogQuery } from "./react/progressiveCatalogQuery"
export {
  type AccountNetworkSettingsController,
  useAccountNetworkSettings,
} from "./react/useAccountNetworkSettings"
export { useBrainstormVerification } from "./react/useBrainstormVerification"
export { useBtcUsdRate, useDisplayBtcUsdRate } from "./react/useBtcUsdRate"
export { useCart } from "./react/useCart"
export { useCommerceInbox } from "./react/useCommerceInbox"
export {
  type InboxDeclarationStatus,
  useInboxDeclaration,
} from "./react/useInboxDeclaration"
export {
  MerchantPaymentAutomationProvider,
  useMerchantPaymentAutomation,
} from "./react/useMerchantPaymentAutomation"
export {
  MerchantReadinessProvider,
  useMerchantReadinessState,
} from "./react/useMerchantReadinessContext"
export {
  type MerchantTrustContext,
  useMerchantTrustContext,
} from "./react/useMerchantTrustContext"
export {
  type Nip05TrustStatus,
  useNip05Verification,
} from "./react/useNip05Verification"
export { useNip07Availability } from "./react/useNip07Availability"
export { useNwcConnection } from "./react/useNwcConnection"
export {
  type OptimisticConversationMessage,
  type OptimisticConversationScope,
  type OptimisticMessageDeliveryState,
  useOptimisticConversationMessages,
} from "./react/useOptimisticConversationMessages"
export { usePrivateInboxSetup } from "./react/usePrivateInboxSetup"
export { useProductCartFulfillment } from "./react/useProductCartFulfillment"
export { useProductImageUpload } from "./react/useProductImageUpload"
export { useProfile } from "./react/useProfile"
export { useProfileSearch } from "./react/useProfileSearch"
export { getProfileSingletonQueryKey, useProfiles } from "./react/useProfiles"
export { useProjectTipReceipt } from "./react/useProjectTipReceipt"
export {
  ShopperPresetsProvider,
  type ShopperPresetsUnlockState,
  useShopperPresets,
} from "./react/useShopperPresets"
export { useShopperPricing } from "./react/useShopperPricing"
export { useShopperTrustEvidence } from "./react/useShopperTrustEvidence"
export { useSignerPairing } from "./react/useSignerPairing"
export { useTimeBoundaryNow } from "./react/useTimeBoundaryNow"
export { useUnreadDirectMessageCount } from "./react/useUnreadDirectMessageCount"
export { useUpdateProfile } from "./react/useUpdateProfile"

// configuration and utilities
export { buildBugReportUrl } from "./bug-report"
export { conduitBuildInfo, getCommitUrl } from "./build-info"
export { CANONICAL_APP_RELAY_DEFINITIONS, config } from "./config"
