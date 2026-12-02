// Event checks for shopper trust: signed-event shape and order, the latest
// event per author, zap receipt parsing and NIP-56 report reading. Pure; the
// workflow that reads relays is in engine/merchant/shopper-trust.ts.

import {
  decodeLightningInvoiceAmount,
  parseZapReceiptDescription,
  validateZapInvoiceDescriptionBinding,
} from "../checkout"
import { EVENT_KINDS, type SignedPublicNostrEvent } from "../kernel"
import { normalizeHexPubkey } from "../kernel/pubkey"
import { tryNormalizeRelayUrl } from "../network"
import { getFollowListPubkeySet } from "./follow-list"
import { NIP56_REPORT_TYPES, type Nip56ReportType } from "./shopper-trust"

const FUTURE_EVENT_TOLERANCE_SECONDS = 5 * 60
const MAX_ZAP_EVENT_TAGS = 128
const MAX_ZAP_DESCRIPTION_CHARS = 64 * 1024
const MAX_ZAP_INVOICE_CHARS = 16 * 1024

type ZapParties = {
  requestId: string
  senderPubkey: string
  recipientPubkey: string
}

export type ZapCandidate = ZapParties & {
  request: SignedPublicNostrEvent
}

export type ZapCandidateParseResult = {
  candidate: ZapCandidate | null
  truncated: boolean
}

function toSignedEventCandidate(value: unknown): SignedPublicNostrEvent | null {
  const candidate = value
  if (!candidate || typeof candidate !== "object") return null

  const event = candidate as Partial<SignedPublicNostrEvent>
  if (
    typeof event.id !== "string" ||
    typeof event.pubkey !== "string" ||
    typeof event.created_at !== "number" ||
    typeof event.kind !== "number" ||
    typeof event.content !== "string" ||
    typeof event.sig !== "string" ||
    !Array.isArray(event.tags) ||
    !event.tags.every(
      (tag) =>
        Array.isArray(tag) && tag.every((entry) => typeof entry === "string")
    )
  ) {
    return null
  }

  return event as SignedPublicNostrEvent
}

export function dedupeEventCandidates(
  events: readonly unknown[]
): SignedPublicNostrEvent[] {
  const byId = new Map<string, SignedPublicNostrEvent>()
  for (const event of events) {
    const candidate = toSignedEventCandidate(event)
    if (candidate) byId.set(candidate.id, candidate)
  }
  return [...byId.values()]
}

export function compareEventsNewestFirst(
  left: SignedPublicNostrEvent,
  right: SignedPublicNostrEvent
): number {
  if (left.created_at !== right.created_at) {
    return right.created_at - left.created_at
  }
  return left.id.localeCompare(right.id)
}

export function isWithinFutureTolerance(
  event: SignedPublicNostrEvent,
  nowSeconds: number
): boolean {
  return event.created_at <= nowSeconds + FUTURE_EVENT_TOLERANCE_SECONDS
}

function eventIsNewer(
  candidate: SignedPublicNostrEvent,
  current: SignedPublicNostrEvent
): boolean {
  return compareEventsNewestFirst(candidate, current) < 0
}

export function latestEventsByAuthor(
  events: readonly SignedPublicNostrEvent[]
): Map<string, SignedPublicNostrEvent> {
  const latest = new Map<string, SignedPublicNostrEvent>()
  for (const event of events) {
    const current = latest.get(event.pubkey)
    if (!current || eventIsNewer(event, current)) {
      latest.set(event.pubkey, event)
    }
  }
  return latest
}

export function eventTagsPubkey(
  event: SignedPublicNostrEvent,
  pubkey: string
): boolean {
  return getFollowListPubkeySet(event).has(pubkey)
}

function isValidEventCoordinate(value: string): boolean {
  const match = /^(\d+):([0-9a-f]{64}):(.*)$/.exec(value)
  if (!match) return false
  const kind = Number(match[1])
  return (
    Number.isSafeInteger(kind) &&
    (kind === 0 ||
      kind === 3 ||
      (kind >= 10_000 && kind < 20_000) ||
      (kind >= 30_000 && kind < 40_000))
  )
}

export function parseZapCandidate(
  event: SignedPublicNostrEvent,
  nowSeconds: number
): ZapCandidateParseResult {
  if (
    event.kind !== EVENT_KINDS.ZAP_RECEIPT ||
    event.created_at > nowSeconds + FUTURE_EVENT_TOLERANCE_SECONDS
  ) {
    return { candidate: null, truncated: false }
  }
  if (event.tags.length > MAX_ZAP_EVENT_TAGS) {
    return { candidate: null, truncated: true }
  }

  const recipientTags = event.tags.filter(([name]) => name === "p")
  const senderTags = event.tags.filter(([name]) => name === "P")
  const eventReferenceTags = event.tags.filter(([name]) => name === "e")
  const coordinateTags = event.tags.filter(([name]) => name === "a")
  const descriptions = event.tags.filter(([name]) => name === "description")
  const invoices = event.tags.filter(([name]) => name === "bolt11")
  if (
    recipientTags.length !== 1 ||
    senderTags.length > 1 ||
    eventReferenceTags.length > 1 ||
    coordinateTags.length > 1 ||
    (eventReferenceTags.length === 1 &&
      !/^[0-9a-f]{64}$/.test(eventReferenceTags[0]?.[1] ?? "")) ||
    (coordinateTags.length === 1 &&
      !isValidEventCoordinate(coordinateTags[0]?.[1] ?? "")) ||
    descriptions.length !== 1 ||
    invoices.length !== 1
  ) {
    return { candidate: null, truncated: false }
  }

  const recipientPubkey = normalizeHexPubkey(recipientTags[0]?.[1] ?? "")
  const description = descriptions[0]?.[1]
  const invoice = invoices[0]?.[1]
  if (!recipientPubkey || !description || !invoice) {
    return { candidate: null, truncated: false }
  }
  if (
    description.length > MAX_ZAP_DESCRIPTION_CHARS ||
    invoice.length > MAX_ZAP_INVOICE_CHARS
  ) {
    return { candidate: null, truncated: true }
  }

  const request = toSignedEventCandidate(
    parseZapReceiptDescription(description)
  )
  if (
    !request ||
    request.kind !== EVENT_KINDS.ZAP_REQUEST ||
    event.created_at < request.created_at - 5
  ) {
    return { candidate: null, truncated: false }
  }

  const requestRecipientTags = request.tags.filter(([name]) => name === "p")
  const requestRelayTags = request.tags.filter(([name]) => name === "relays")
  const requestRecipientPubkey = normalizeHexPubkey(
    requestRecipientTags[0]?.[1] ?? ""
  )
  const senderPubkey = normalizeHexPubkey(request.pubkey)
  const receiptSenderPubkey =
    senderTags.length === 1
      ? normalizeHexPubkey(senderTags[0]?.[1] ?? "")
      : null
  if (
    requestRecipientTags.length !== 1 ||
    requestRelayTags.length !== 1 ||
    !requestRelayTags[0]
      ?.slice(1)
      .some((relayUrl) => tryNormalizeRelayUrl(relayUrl).ok) ||
    !requestRecipientPubkey ||
    requestRecipientPubkey !== recipientPubkey ||
    !senderPubkey ||
    (senderTags.length === 1 && receiptSenderPubkey !== senderPubkey) ||
    !validateZapInvoiceDescriptionBinding({
      invoice,
      zapRequestJson: description,
    }).ok
  ) {
    return { candidate: null, truncated: false }
  }

  const requestAmountTags = request.tags.filter(([name]) => name === "amount")
  if (requestAmountTags.length > 1) {
    return { candidate: null, truncated: false }
  }
  if (requestAmountTags.length === 1) {
    const rawAmount = requestAmountTags[0]?.[1] ?? ""
    const requestAmount = /^\d+$/.test(rawAmount)
      ? Number(rawAmount)
      : Number.NaN
    const invoiceAmount = decodeLightningInvoiceAmount(invoice).msats
    if (
      !Number.isSafeInteger(requestAmount) ||
      requestAmount <= 0 ||
      invoiceAmount !== requestAmount
    ) {
      return { candidate: null, truncated: false }
    }
  }

  return {
    candidate: {
      requestId: request.id,
      senderPubkey,
      recipientPubkey,
      request,
    },
    truncated: false,
  }
}

export function reportType(
  event: SignedPublicNostrEvent,
  shopperPubkey: string
): Nip56ReportType | null {
  const target = event.tags.find(
    ([name, pubkey]) => name === "p" && pubkey === shopperPubkey
  )
  const rawType = target?.[2]?.trim().toLowerCase()
  return NIP56_REPORT_TYPES.includes(
    rawType as (typeof NIP56_REPORT_TYPES)[number]
  )
    ? (rawType as (typeof NIP56_REPORT_TYPES)[number])
    : null
}

export function reportWasDeleted(
  report: SignedPublicNostrEvent,
  deletions: readonly SignedPublicNostrEvent[]
): boolean {
  return deletions.some(
    (deletion) =>
      deletion.kind === EVENT_KINDS.DELETION &&
      deletion.pubkey === report.pubkey &&
      deletion.tags.some(
        ([name, eventId]) => name === "e" && eventId === report.id
      )
  )
}
