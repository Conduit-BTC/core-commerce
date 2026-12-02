import { useState } from "react"
import { createFileRoute } from "@tanstack/react-router"
import { useAuth } from "@conduit-markets/core"
import {
  useWallets,
  useWalletBalanceUpdates,
} from "@conduit-markets/core/react/useWallets"
import {
  useWalletAddress,
  type WalletAddressSuggestion,
} from "@conduit-markets/core/react/useWalletAddress"
import { Wallets } from "@conduit-markets/ui"
export const Route = createFileRoute("/wallet")({ component: WalletsPage })
function WalletsPage() {
  const auth = useAuth()
  const wallets = useWallets()
  useWalletBalanceUpdates(wallets)
  const [suggestion, setSuggestion] = useState<WalletAddressSuggestion | null>(
    null
  )
  const addressController = useWalletAddress({
    suggestion,
    onDismiss: () => setSuggestion(null),
    appId: "market",
  })
  return (
    <Wallets
      auth={auth}
      wallets={wallets}
      addressController={addressController}
      onSuggestAddress={setSuggestion}
    />
  )
}
