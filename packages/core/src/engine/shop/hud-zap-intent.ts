import {
  HUD_ZAP_INTENT_TTL_MS,
  type HudZapAuthorization,
} from "../../protocol/checkout/hud-zap-intent"

let pendingIntent: HudZapAuthorization | null = null

export function armHudZapIntent(intent: HudZapAuthorization): void {
  pendingIntent = intent
}

export function consumeHudZapIntent(
  merchantPubkey: string | undefined,
  purchaseId: string | undefined,
  nowMs = Date.now()
): HudZapAuthorization | null {
  const intent = pendingIntent
  pendingIntent = null
  return intent &&
    merchantPubkey === intent.merchantPubkey &&
    purchaseId === intent.purchaseId &&
    nowMs >= intent.createdAt &&
    nowMs - intent.createdAt <= HUD_ZAP_INTENT_TTL_MS
    ? intent
    : null
}
