import { refreshRelaySessionSettings } from "@conduit/core"

export function resetSharedRelayClient(): void {
  refreshRelaySessionSettings()
}
