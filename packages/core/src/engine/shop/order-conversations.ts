import {
  getBuyerConversationList,
  getCachedBuyerConversationList,
  type CommerceResult,
} from "../catalog/commerce"
import type { BuyerConversation } from "../../protocol/orders/buyer-order-conversations"

export async function fetchBuyerConversations(
  buyerPubkey: string
): Promise<CommerceResult<BuyerConversation[]>> {
  return await getBuyerConversationList({
    principalPubkey: buyerPubkey,
    limit: 200,
  })
}

export async function fetchCachedBuyerConversations(
  buyerPubkey: string
): Promise<CommerceResult<BuyerConversation[]>> {
  return await getCachedBuyerConversationList({
    principalPubkey: buyerPubkey,
    limit: 200,
  })
}
