import { setActiveRelaySettingsScope } from "../storage/relay-settings-store"
import {
  __resetPublicReaderTestState,
  closePublicRelayConnections,
  refreshPublicRelayConnectionsWhenIdle,
} from "./relay-reader"

/** Close shared public relay connections, for example on sign-out. */
export function disconnectRelaySession(): void {
  closePublicRelayConnections()
}

export function refreshRelaySessionSettings(scope?: string | null): void {
  if (scope !== undefined) {
    setActiveRelaySettingsScope(scope)
  }
  closePublicRelayConnections()
}

/** Apply same-session relay settings without disturbing active relay work. */
export function refreshRelaySessionSettingsWhenIdle(
  scope?: string | null
): void {
  if (scope !== undefined) {
    setActiveRelaySettingsScope(scope)
  }

  // A same-session settings refresh can arrive while normal app reads are in
  // flight. Each later planned operation rechecks its account exclusions at
  // the final I/O boundary, so closing connections here is unnecessary and
  // could interrupt active signer or relay work. Identity transitions still
  // close them through disconnectRelaySession().
  refreshPublicRelayConnectionsWhenIdle()
}

export function __resetRelaySessionTestState(): void {
  disconnectRelaySession()
  __resetPublicReaderTestState()
}
