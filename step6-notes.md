# Notes collected during step 6 (app lib into core), for the docs commit

## Left in the apps and why
- market: screen copy/labels/routes; hooks useProgressiveProducts, useMarketBrowseModel, useSellerDirectory, useMarketHeaderSuggestions (curated merchant list is app data -> setting in step 9); useCheckoutIntentImport (router); useCartReadiness, useMerchantCheckoutCapability, useMerchantIdentities (call screen-copy functions); pricing.ts (wrappers named like core root functions: getProductPriceDisplay, getComparablePriceValue, compareCommercePrices); sortBrowseProducts/hasUnavailablePriceForBrowseSort (use those wrappers); getMerchantIdentityView (fallback name copy); computeOrderTimelineStatuses (state rule typed with @conduit/ui StatusStepperRowStatus).
- ui: useRelaySettingsReview hook (builds copy inline via operationMessage), persistRelayOrderPreference; inline logic in ProjectTip, Wallets, InvoicePayment, PrivateAttachment, ProductImageUrlCollectionField, CommerceInboxRecovery.
- merchant: dashboard-charts.ts whole (reporting rule uses label tables inline); label tables, dialog copy, getMerchantConversationStatusDisplay.

## Decisions
- cart repository moved whole to storage-dexie/shopping-cart-repository.ts (state + queue + 2 transactions), like stock files.
- guest key store subpath blocked in package.json.
- NWC provider stays in engine/wallet/wallet-payment-coordinator.ts (reads configured network).
- seller bundle now contains the buyer payment coordinator (root export); inert at load; curated exports step fixes.
- pending invoice store interface -> engine/ports.
- error messages are not presentation; move with rules.
- guest contact: email only (commit 2ab4a364).

## Bugs / oddities for known-issues.md
- protocol/orders/order-conversation-projections.ts:12 private getConversationPreview near-duplicates the moved one in order-conversation-display.ts.
- Skeleton.tsx (ui) is not Prettier-formatted.
- Cart: once a cart write fails or four attempts lose to another tab, the tab stays in memory mode until reload; a later consumeCartPurchase removes bought lines only in memory, stored row keeps them (not checked what app shows after reload).
- authorizeCurrentCheckoutItems returns ok when only stock or title changed (fingerprint excludes them); restructure-map.md says it refuses on stock difference.
- installCheckoutIntentPurchase returns "unchanged" after refreshing line snapshots and raising the revision.
- Referral source must be the registrable domain itself; shop.example.com rejected and clears binding.
- Dead exports: getCartHudCheckoutCapability (+types, fallback message), requiresCheckoutOrderRecovery, createGuestOrderSigningIdentity, readCheckoutShippingInitialization, initializeCartRepository, createCheckoutReferralSessionFence, ISO_COUNTRY_RE, getShippingRecipientName, hasPreservedShippingRecipientName; settlePendingProgressiveRefreshes; bindCartItemsToFreshProductPricing (comment says it is the guard binding cart prices to fresh signed product!), applyAuthorizedAnonZapPricing, getAuthorizedAnonZapDestinationEligibility, doesAuthorizedAnonZapPricingMatchOrder, hasAuthorizedAnonZapPricingChanged; fetchBuyerConversations, fetchCachedBuyerConversations (engine/shop/order-conversations.ts imported by nothing); computeOrderTimelineStatuses export unused; formatWalletMsatsAsSats, WalletProviderRegistry export; __resetShopperPricePreferenceForTests; getMerchantOrderRequiresShipping; isNwcSettlementMatch export.
- apps/market/src/routes/orders.tsx reads db.paymentAttempts.get (≈2681) and db.orderLifecycles.get (≈2398) directly from the route.
- buildDefaultZapContent ignores merchantName and mode.
- getNwcPaymentReadiness in shared engine/wallet has messages saying "Market is using …"; payCheckoutInvoice called with appId "market"/app "conduit-market"; proof tagged "market": app identity hard-coded in core.
- getSessionStorage + SessionStorageLike duplicated in three platform-web/storage files.
- Payment service test seams bypassed: runOrderPrivateFallback (storage-unavailable branch), resendOrderProof, submitExternalPaymentProof, deliverReceiptLinkedProof, prepareMerchantInvoicePaymentAction call storage directly, not via dependencies.
- Truncated comment in runOrderPaymentInternal ("Receipt relays are an explicit public payment policy. The shared / There is intentionally no ambient relay pool.").
- deriveOrderHeaderStatus has two adjacent identical branches when paid; getMerchantConversationStatusDisplay ends with two identical returns.
- Comments that travelled: order-publish header now atop protocol/orders/order-publish-rules.ts; stray stepper JSDoc above getOrderFilterPhase in protocol/orders/order-view.ts.
- Stale app paths in test header comments (checkout-pricing, order-payment-service, order-paid-derivation, order-messages, merchant-invoice characterization tests).
- useShopperPricePreference (react/) holds browser-storage code and module state.
- Merchant: two normalizeLud16 helpers disagree (verification trims+lowercases; invoice also validates) -> getMerchantNwcAddressStatus can say "match" for an address invoicing rejects.
- verifyMerchantPaymentCandidates: a throw from publishConfirmation on one match aborts the loop; later matches not confirmed that pass, counts lost.
- findCandidate takes the first buyer order message without checking its order id against the conversation (unlike getMerchantOrderPlacedAt); dashboard orderMessageOf does not check sender.
- hasAcceptedInvoiceInEncryptedHistory compares invoices with === while others trim+lowercase.
- docs restructure-map.md/json and money-path-findings.md name old app paths.

## From the merchant stock batch (c. commit after 30f66a96)
- Left in app: merchant-order-acceptance-publication.ts whole (name collision resumeMerchantOrderAcceptancePublication with the core fn it wraps; private type Session shared); stock display labels; ProductDeliveryNotice builders (inline copy); getProductSignerRequestMessage.
- Extractions: cacheCurrentListingEvidence (2 reads + 1 transaction), repairSupersededStagedProductWrite (2 reads). Read by me; equivalent.
- isVerifiedNostrEvent must be imported via protocol/kernel/verified-event (a test forbids the table file).
- Two exported uniqueRelayUrls in protocol with different behaviour (network/relay-url.ts normalises; catalog/merchant-listing-delivery-rules.ts only dedupes).
- Staged job paired with a deletion: the repair can never succeed; storage fn always throws "Paired product deletion needs manual reconciliation".
- Repair compares merchantPubkey exactly while the storage function trims+lowercases.
- Each new PendingProductStockDeliveryStore() has its own in-memory fallback; publish/repair paths don't share with Orders route when storage is down.
- clientAppId "merchant" hard-coded in drafts in engine/merchant/product-publishing.ts.
- Buyer bundle can reach seller's listing/deletion workers through the root (inert at load).
- Duplicates: uniqueRelayUrls private copy in merchant-deletion-delivery.ts; mergeRelayUrls in product-publishing.ts and app product-delivery.ts; WORKER_INTERVAL_MS twice; private signedEventsMatch beside exported one; getBrowserStorage in productDraft.ts and productDraftReturn.ts.
- Unused exports (same at HEAD): deliverSignedProductEvent, deliverSignedProductEventBundle, publishCanonicalProductEvents, signAndPublishProductListing, prepareProductPublicationListings, checkpointSignedOrderStockDelivery, doesOrderStockDecisionCoverAdjustment, getOrderStockDecisionFollowUpAdjustment, resolveProductListingRelayTargets, productListingJobToPublishResult, resumeStagedProductListingDeliveries, resumePendingProductListingDeliveries, resumePendingProductDeletionDeliveries, publishMerchantInventoryProduct (app), LOW_STOCK_THRESHOLD.

## From the merchant editor batch
- Left in app: productDraftReturn.ts (navigation state, hard-codes "/products"); help text/labels (getProductShippingCurrencyLabel, getProductShippingCostHelpText, getProductTagEditFeedback, product inbox guidance copy, getMerchantPrivateInboxReadinessPresentation (unused)); app copy of inferMerchantOrigin in market-links.ts (unused, identical to core's).
- Two ShippingConfig types in core: protocol/shipping/shipping-option.ts (root) and protocol/shipping/merchant-shipping-config.ts (app's, adds shipsFrom; off root, subpath import). To reconcile.
- engine/merchant/merchant-readiness.ts and product-inbox-readiness.ts import the type InboxDeclarationStatus from react/useInboxDeclaration.ts.
- protocol/shipping/shipping-policy-form.ts calls crypto.randomUUID() for draft row ids (purity tool flags it; boundary check does not).
- Storage key constants conduit:merchant:nwc_uri, conduit:merchant:shipping_config, conduit:merchant-readiness-storage (event name) live in protocol/checkout/merchant-readiness.ts; product draft keys in protocol/catalog/product-draft.ts.
- parseMerchantAuthHandoffSearch (route-search parsing) moved with market-links to engine/catalog.
- Unused exports: getProductPriceInputStep, assertPublishableProductShippingCost, saveProductDraft, clearProductDraft, createProductVariationAxis.
- scripts/generate-merchant-places.ts path updated by me to the moved state table.

## From the screen database reads change (step 8, safe part)
- Seller dashboard "Open orders" card is computed from orderMessages, a legacy table no code writes (inbox migration only reads and deletes it): on current data the count is 0; latestOrders from the same function is computed and never used.
- fetchDashboardStatsFromCacheOnly throws TypeError if a cached row's rawContent is the JSON text null.
- getOrderLifecycle (async) and getOrderLifecycleRow have the same body; buyer orders.tsx imports both.
- getMerchantInventoryAcceptedOrder and getMerchantInventoryProduct stay on the root and take a database handle as first parameter; no app passes one now.
- scripts/support/configure_core.ts reads MODE env as app mode (harness note).
- db still exported from core root and db/index.ts; 10 test files import it from the root.
