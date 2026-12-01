// What the tests import from core's internals, by defining module.
export {
  configuredRelayTargets,
  createInMemoryAccountNetworkLocalStateRepository,
  filterEligibleAccountRelayTargets,
} from "./engine/account/account-network-local-state"
export {
  __resetAccountNetworkMutationLocksForTests,
  createInMemoryAccountNetworkMutationRepository,
} from "./engine/account/account-network-mutation"
export { readLatestFollowLists } from "./engine/account/follows"
export {
  __resetPrivateInboxSetupForTests,
  defaultPrivateInboxRelayUrls,
  ensurePrivateInbox,
  type EnsurePrivateInboxDependencies,
  type EnsurePrivateInboxOutcome,
} from "./engine/account/private-inbox-setup"
export { createSelectedProfileContext } from "./engine/account/profile-cache"
export { searchNetworkProfiles } from "./engine/account/profile-search"
export { getProtectedReadAuthorization } from "./engine/account/protected-read-authorization"
export {
  activateAccountSigner,
  retireAccountSigner,
  SessionSigner,
} from "./engine/account/session-signer"
export {
  __resetCommerceTestOverrides,
  __setCommerceTestOverrides,
  type CommerceQueryMeta,
  getCachedMarketplaceProducts,
  getCachedMerchantStorefront,
  getCachedProductDetail,
  getCachedProductsByIds,
  getDirectMessageThread,
  getMarketplaceProducts,
  getMarketplaceProductsProgressive,
  getMerchantStorefront,
  getProductDetail,
  getProductsByIds,
  getProfiles,
  isCommerceReadIncomplete,
  type MarketplaceProductsQuery,
  projectCommerceInbox,
} from "./engine/catalog/commerce"
export {
  cacheSignedProductDeletionEvent,
  cacheSignedProductListingEvent,
  getLocalProductDeletionSnapshot,
  subscribeLocalProductRevisionChanges,
} from "./engine/catalog/product-cache"
export { buildFixedShippingOptionEventDraft } from "./engine/catalog/shipping"
export {
  createMerchantOrderInvoice,
  type MerchantInvoiceForm,
  resendMerchantOrderInvoice,
} from "./engine/merchant/fulfilment/invoice-actions"
export {
  advanceMerchantOrderStatus,
  commitMerchantOrderInventory,
  confirmMerchantOrderPayment,
  reopenMerchantOrder,
  retryMerchantAcceptancePublication,
  sendMerchantOrderNote,
  sendMerchantShippingUpdate,
} from "./engine/merchant/fulfilment/order-actions"
export type {
  MerchantFulfilmentDependencies,
  MerchantOrderScope,
  StockDeliveryUpdate,
} from "./engine/merchant/fulfilment/scope"
export {
  getUnsettledStockDeliveries,
  recoverMerchantOrderStockUpdate,
  settleMerchantOrderStockUpdate,
} from "./engine/merchant/fulfilment/stock-settlement"
export {
  runMerchantOrderStockUpdate,
  updateMerchantOrderStock,
} from "./engine/merchant/fulfilment/stock-update"
export { recoverMerchantInventoryProduct } from "./engine/merchant/merchant-inventory-recovery"
export {
  type CreateMerchantInvoiceInput,
  createMerchantInvoiceModule,
  loadMerchantInvoiceReceivingAuthority,
  type MerchantInvoiceDependencies,
} from "./engine/merchant/merchant-invoice"
export {
  acceptMerchantOrder,
  readMerchantAcceptedOrder,
  resumeMerchantOrderAcceptancePublication,
} from "./engine/merchant/merchant-order-acceptance"
export {
  buildMerchantOrderRumorTags,
  type PublishMerchantOrderMessageResult,
} from "./engine/merchant/merchant-order-publish"
export {
  acceptMerchantOrderForWalletPayment,
  publishMerchantWalletPaymentConfirmation,
  verifyMerchantPaymentCandidates,
} from "./engine/merchant/merchant-payment-verification"
export {
  confirmMerchantPayment,
  publishMerchantPaymentConfirmation,
} from "./engine/merchant/order-payment-release"
export { buildProductListingEventDraft } from "./engine/merchant/product-event-drafts"
export { createShippingPolicyDraft } from "./engine/merchant/shipping-policy-draft"
export { buildShippingPolicyEventDraft } from "./engine/merchant/shipping-policy-event-draft"
export { CommerceInbox } from "./engine/messaging/commerce-inbox"
export {
  createInMemoryInboxDeclarationEvidenceRepository,
  mergeInboxDeclarationEvidence,
} from "./engine/messaging/inbox-declaration-evidence"
export { publishPrivateDeliveryLeg } from "./engine/messaging/private-message-delivery"
export {
  __resetInboxDeclarationCache,
  primeInboxDeclarationEvidence,
  readRetainedInboxDeclarationEvidence,
} from "./engine/messaging/private-message-retained-evidence"
export { resolveInboxDeclaration } from "./engine/messaging/private-message-routing"
export type { MerchantPendingInvoiceStore } from "./engine/ports/merchant-pending-invoice-store"
export {
  type NostrEventSigner,
  type NostrKeySigner,
  NostrSignerError,
} from "./engine/ports/nostr-event-signer"
export { planLegacyDirectMessageRead } from "./engine/runtime/commerce-read-relay-plan"
export { resolveOwnerRelayList } from "./engine/runtime/owner-relay-list-evidence"
export {
  __resetOwnerRelayListEvidenceForTests,
  createInMemoryOwnerRelayListEvidenceRepository,
  readRetainedOwnerRelayList,
  reconcileOwnerRelayListEvidence,
} from "./engine/runtime/owner-relay-list-evidence-store"
export {
  __resetRelayPublishTestOverrides,
  __setRelayPublishTestOverrides,
  RelayPublishDiagnosticsError,
} from "./engine/runtime/relay-publish"
export { authorizeCurrentCheckoutItems } from "./engine/shop/checkout-authorization"
export { findCheckoutOrderRecoveryForPurchase } from "./engine/shop/checkout-session/order-attempt"
export { payCheckoutNow } from "./engine/shop/checkout-session/pay-now"
export { placeCheckoutOrder } from "./engine/shop/checkout-session/place-order"
export type {
  CheckoutAvailabilityRefresh,
  CheckoutScope,
  CheckoutSessionDependencies,
} from "./engine/shop/checkout-session/scope"
export { getCheckoutWalletState } from "./engine/shop/checkout-session/wallet-state"
export { getSessionGuestOrderSigningIdentity } from "./engine/shop/guest-order-identity"
export { prepareGuestProjectTip } from "./engine/shop/guest-project-tip"
export {
  armHudZapIntent,
  consumeHudZapIntent,
} from "./engine/shop/hud-zap-intent"
export { reconcileOrderPaymentForDisplay } from "./engine/shop/order-payment-recovery"
export { runOrderRetryPayment } from "./engine/shop/order-payment-retry"
export {
  isOrderPaymentRunning,
  type OrderPaymentContext,
  type OrderPaymentDependencies,
  runOrderPayment,
  runOrderPrivateFallback,
  submitExternalPaymentProof,
} from "./engine/shop/order-payment-service"
export {
  type BuyerOrderActionDependencies,
  type BuyerOrderScope,
  type BuyerPaymentChoice,
  checkMerchantInvoiceUse,
  confirmBuyerPaymentAddressUpdate,
  payBuyerMerchantInvoice,
  prepareBuyerMerchantInvoice,
  renewExpiredBuyerInvoice,
  reportBuyerExternalPayment,
  reportPriorExpiredBuyerInvoice,
  resendBuyerOrderProof,
  retryBuyerOrderPayment,
} from "./engine/shop/order-tracking/payment-actions"
export {
  type BuyerOrderCart,
  continueAcceptedBuyerCheckout,
  retryStagedOrderDelivery,
} from "./engine/shop/order-tracking/recovery-actions"
export { buildOrderViewModel } from "./engine/shop/order-tracking/view-model"
export { getPublicFeedReadPlan } from "./engine/shop/public-feed-read-scope"
export {
  getWalletDefaultUpdates,
  type SetWalletDefaultInput,
  type WalletDescriptor,
  WalletRegistry,
  type WalletRegistryStore,
} from "./engine/wallet/index"
export { payCheckoutInvoice } from "./engine/wallet/payment-rails"
export { getKnownWalletPaymentConstraint } from "./engine/wallet/wallet-readiness"
export {
  BTC_USD_RATE_QUERY_KEY,
  fetchBtcUsdRate,
  getBtcUsdRateQueryKey,
  getConfiguredBtcUsdRate,
  getConfiguredPricingRateQuote,
} from "./platform-web/rates/btc-usd-rate"
export { admitPublicEvent } from "./platform-web/relay/public-event-verification"
export { __resetRelayHealth } from "./platform-web/relay/relay-health"
export {
  closePublicRelayConnections,
  type PublicRelayReadSocket,
  verifySignedEvents,
} from "./platform-web/relay/relay-reader"
export { getLocalProductStockRecoveryForOrder } from "./platform-web/storage-dexie/local-product-stock"
export {
  acceptMerchantInventoryOrder,
  commitMerchantInventoryStockEdit,
  getMerchantInventoryAcceptedOrder,
  getMerchantInventoryProduct,
  initializeMerchantInventoryProduct,
  type MerchantInventoryOrderItem,
  readMerchantInventoryAvailability,
  resumeMerchantInventoryPublication,
} from "./platform-web/storage-dexie/merchant-inventory"
export {
  bindMerchantInvoiceForPayment,
  claimExpiredOrderInvoiceForRetry,
  claimExternalOrderPaymentProof,
  claimOrderLifecyclePayment,
  claimOrderLifecyclePrivateFallbackPayment,
  claimOrderLifecycleUpdatedAddressPayment,
  claimOrderPaymentProofDelivery,
  createOrderLifecycle,
  fenceClaimedOrderLifecyclePaymentAuthority,
  getOrderLifecycle,
  listOrderLifecycles,
  patchClaimedOrderLifecyclePayment,
  patchOrderLifecycle,
  pruneExpiredGuestOrderData,
  reconcileInterruptedOrderPayment,
  reconcileInterruptedOrderProofDelivery,
  reconcileLegacyInterruptedOrderPayment,
  recordObservedOrderPaymentReceipt,
  recordOrderPaymentPreparationFailure,
  recordOrderPaymentProofDelivery,
  recordOrderPaymentReceiptTimeout,
  recordOrderPaymentWalletSuccessRecovery,
  renewOrderLifecyclePaymentClaim,
  renewOrderPaymentProofDeliveryClaim,
  replaceOrderPaymentTarget,
} from "./platform-web/storage-dexie/order-lifecycle"
export {
  listCheckoutOrderAttemptIds,
  rememberCheckoutOrderAttempt,
} from "./platform-web/storage/checkout-order-attempt-store"
export { listSessionGuestOrderIds } from "./platform-web/storage/guest-order-identity-store"
export {
  PendingProductStockDeliveryStore,
  ProductStockDecisionStore,
} from "./platform-web/storage/product-stock-store"
export {
  type CartItem,
  createCartItemFromProduct,
  getCartCommerceFingerprint,
  getCartFulfillmentLane,
  getCartProductAvailability,
  getCartPublicZapPolicy,
  groupCartPurchases,
} from "./protocol/cart/cart-model"
export type { CartPurchaseBatches } from "./protocol/cart/cart-repository-rules"
export { hasExactLiveProductAvailabilityEvidence } from "./protocol/catalog/commerce-read-model"
export { evaluateListingAvailability } from "./protocol/catalog/listing-availability"
export type {
  CachedProduct,
  CachedProductTombstone,
  Product,
} from "./protocol/catalog/model"
export { buildLocalProductRetryNotice } from "./protocol/catalog/product-delivery-notice"
export { parseProductEvent } from "./protocol/catalog/product-event"
export {
  type ProductPublishFormValues,
  validateProductPublishForm,
} from "./protocol/catalog/product-form"
export {
  productSchema,
  type ProductSchema,
  productShippingAdjustmentsSchema,
} from "./protocol/catalog/product-schema"
export type { CommerceProductRecord } from "./protocol/catalog/product-selection"
export {
  buildOrderStockAdjustments,
  type OrderStockAdjustment,
} from "./protocol/catalog/product-stock"
export {
  checkoutMessageText,
  deriveCheckoutAutoZapState,
  deriveCheckoutEligibility,
} from "./protocol/checkout/checkout-eligibility"
export { requiresAcceptedOrderPaymentContinuation } from "./protocol/checkout/checkout-order-attempt"
export {
  buildCheckoutPricingIntent,
  getCheckoutShippingCost,
  getCheckoutZapVisibility,
} from "./protocol/checkout/checkout-payment"
export { DEFAULT_CHECKOUT_SHIPPING } from "./protocol/checkout/checkout-session"
export type { ShippingFormState } from "./protocol/checkout/checkout-validation"
export {
  getHudZapAuthorizationRejection,
  type HudZapAuthorization,
} from "./protocol/checkout/hud-zap-intent"
export {
  decodeLightningInvoiceMetadata,
  isLightningPaymentPreimageForInvoice,
} from "./protocol/checkout/lightning-invoice"
export type {
  OrderLifecycle,
  OrderPaymentTarget,
  StoredPaymentAttempt,
} from "./protocol/checkout/model"
export {
  deriveOrderLifecyclePhase,
  getOrderLifecyclePaymentAdmission,
  GUEST_ORDER_LOCAL_RETENTION_MS,
  isGuestOrderDataExpired,
  isLegacyInterruptedOrderPayment,
  LEGACY_ORDER_PAYMENT_RECOVERY_GRACE_MS,
  ORDER_PAYMENT_CLAIM_LEASE_MS,
  ORDER_PAYMENT_INTERRUPTED_AFTER_WALLET_ERROR,
  ORDER_PAYMENT_INTERRUPTED_BEFORE_WALLET_ERROR,
  ORDER_PROOF_DELIVERY_CLAIM_LEASE_MS,
  type OrderPaymentClaimInput,
} from "./protocol/checkout/order-lifecycle-rules"
export type { OrderPaymentAddressUpdate } from "./protocol/checkout/order-payment-address"
export { canSubmitExternalPaymentReport } from "./protocol/checkout/order-payment-rules"
export {
  AMBIGUOUS_PAYMENT_WARNING,
  type CheckoutPaymentTarget,
} from "./protocol/checkout/payment-rails"
export { getProductPaymentSetupState } from "./protocol/checkout/product-payment-setup"
export type { CachedProfile } from "./protocol/identity/model"
export {
  parseProfileEvent,
  type SelectedProfileContext,
} from "./protocol/identity/profile-frontier"
export { profileFormSchema } from "./protocol/identity/profile-schema"
export {
  attachEventSourceRelayUrl,
  getEventSourceRelayUrls,
  mergeEventSourceRelayUrls,
} from "./protocol/kernel/relay-read-provenance"
export type { SignedPublicNostrEvent } from "./protocol/kernel/signed-event"
export type { VerifiedNostrEvent } from "./protocol/kernel/verified-event"
export { decodeCommerceMessageRumor } from "./protocol/messaging/commerce-message-codec"
export type { InboxDeclarationResolution } from "./protocol/messaging/inbox-declaration-resolution"
export type { PrivateMessageEvent } from "./protocol/messaging/model"
export { emptyAccountNetworkLocalState } from "./protocol/network/account-network-local-state"
export { parseRelayListEvent } from "./protocol/network/relay-list-events"
export { deriveBuyerOrderActions } from "./protocol/orders/buyer-order-actions"
export type { MerchantPendingInvoice } from "./protocol/orders/merchant-invoice-rules"
export { matchesMerchantOrderAcceptance } from "./protocol/orders/merchant-order-acceptance"
export {
  getOrderItemPriceBindingError,
  suggestOrderInvoiceAmountSats,
} from "./protocol/orders/order-price-binding"
export type { MerchantPaymentConfirmationTarget } from "./protocol/orders/merchant-order-action-view"
export type { PublishMerchantOrderMessageInput } from "./protocol/orders/merchant-order-delivery"
export {
  canMerchantIssueOrderInvoice,
  getMerchantConversationQueue,
  getMerchantConversationState,
  getMerchantOrderPhase,
  getMerchantOrderSummary,
  isMerchantConversationActiveFulfillment,
} from "./protocol/orders/merchant-order-phase"
export {
  deriveMerchantOrderStockView,
  deriveMerchantOrderView,
  isReopenConfirmationCurrent,
  type StockDeliveryState,
} from "./protocol/orders/merchant-order-view"
export {
  getMerchantNwcAddressStatus,
  type MerchantPaymentVerificationCandidate,
} from "./protocol/orders/merchant-payment-verification"
export { groupOrderConversationMessages } from "./protocol/orders/order-conversation"
export type { MerchantConversationSummary } from "./protocol/orders/order-conversation-summary"
export {
  buildLightningPaymentProofMessage,
  hasPaymentProofEvidence,
  isPaymentProofEvidenceMessage,
  type ParsedOrderMessage,
  parseOrderMessageRumorEvent,
  serializeOrderRumorContent,
} from "./protocol/orders/order-message"
export {
  orderSchema,
  type OrderSchema,
  statusUpdateMessageSchema,
} from "./protocol/orders/order-schema"
export {
  buildOrderStatusTimeline,
  deriveOrderFlow,
  getEffectiveMerchantOrderStatus,
  getMerchantOrderActions,
  getMerchantOrderReopenTransition,
  getPaymentEvidenceLabel,
  isMerchantOrderAccepted,
  isMerchantOrderPaid,
  orderFlowFromCheckoutMode,
} from "./protocol/orders/order-status"
export {
  extractOrderSummary,
  isExternalPaymentReportMessage,
} from "./protocol/orders/order-summary"
export {
  deriveOrderHeaderStatus,
  getOrderFilterPhase,
  isBuyerOrderPaid,
  type OrderViewModel,
} from "./protocol/orders/order-view"
export {
  type BtcUsdRateQuote,
  compareCommercePrices,
  getComparablePriceValue,
  getCurrencyFractionDigits,
  getProductPriceDisplay,
  getShopperPriceDisplay,
} from "./protocol/pricing/index"
export {
  getCartShippingOptionsAvailable,
  hasPhysicalItemsMissingShippingZone,
  prepareCartFulfillment,
} from "./protocol/shipping/cart-shipping-options"
export {
  getProductShippingOptionAddress,
  type ParsedShippingOption,
  parseShippingOptionEvent,
} from "./protocol/shipping/shipping-option"
export { allocateShippingPolicySats } from "./protocol/shipping/shipping-policy-allocation"
export { getProductShippingMeasurements } from "./protocol/shipping/shipping-policy-form"
export {
  getMerchantShippingPolicyCoordinate,
  parseShippingPolicy,
  shippingMinorUnitsToAmount,
  shippingMoneyToMinorUnits,
} from "./protocol/shipping/shipping-policy-model"
export {
  convertShippingMinor,
  quoteShippingPolicy,
  type ShippingPolicyQuote,
  shippingPolicyQuoteSchema,
} from "./protocol/shipping/shipping-policy-quote"
export { useBtcUsdRate, useDisplayBtcUsdRate } from "./react/useBtcUsdRate"
export type { InboxDeclarationStatus } from "./protocol/messaging/inbox-declaration-resolution"
export { getNwcUriFingerprint } from "./wallets/nwc/nwc"
