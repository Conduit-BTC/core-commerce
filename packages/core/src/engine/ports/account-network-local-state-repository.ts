import type { AccountNetworkLocalState } from "../../protocol/network"
import type { AccountNetworkRoutingPolicy } from "../../protocol/network/account-network-routing-policy"

export interface AccountNetworkLocalStateRepository {
  get(pubkey: string): Promise<AccountNetworkLocalState | undefined>
  replace(
    pubkey: string,
    state: AccountNetworkLocalState
  ): Promise<AccountNetworkLocalState>
  update(
    pubkey: string,
    updater: (current: AccountNetworkLocalState) => AccountNetworkLocalState
  ): Promise<AccountNetworkLocalState>
  replaceRoutingPolicy(
    pubkey: string,
    routingPolicy: AccountNetworkRoutingPolicy,
    updatedAt?: number
  ): Promise<AccountNetworkLocalState>
  updateRoutingPolicy(
    pubkey: string,
    updater: (
      current: AccountNetworkRoutingPolicy
    ) => AccountNetworkRoutingPolicy,
    updatedAt?: number
  ): Promise<AccountNetworkLocalState>
}
