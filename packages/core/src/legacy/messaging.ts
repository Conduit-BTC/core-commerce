/** Public messaging interface. Delivery policy lives in private-message-delivery. */
export * from "./private-message-primitives"
export {
  publishPrivateMessage,
  summarizePrivateMessageSelfDelivery,
  PrivateMessageRelayReadinessError,
  type PublishPrivateMessageInput,
  type PreparedPrivateMessageRecipientDelivery,
  type PublishPrivateMessageResult,
  type PrivateMessagePostAcceptanceResult,
  type PrivateMessageSelfDeliveryStatus,
  type PrivateMessageRelayReadinessReason,
} from "./private-message-delivery"
