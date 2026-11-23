import "./nip07-window"
import {
  tryNormalizeRelayUrl,
  type RelayPreference,
} from "../../protocol/network"

/** The relay preferences a NIP-07 browser extension reports, if it reports any. */
export async function readNip07RelayPreferences(): Promise<RelayPreference[]> {
  if (typeof window === "undefined" || !window.nostr?.getRelays) return []

  try {
    const relays = await window.nostr.getRelays()
    return Object.entries(relays).flatMap(([url, preference]) => {
      const result = tryNormalizeRelayUrl(url)
      if (!result.ok) return []
      return [
        {
          url: result.url,
          readEnabled: !!preference.read,
          writeEnabled: !!preference.write,
        },
      ]
    })
  } catch {
    return []
  }
}
