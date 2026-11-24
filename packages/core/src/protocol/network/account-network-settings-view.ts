// Account network settings view: the operation phase, kind and view shapes, the reviewed change objects and the prepared change handle.

export type AccountNetworkSettingsOperationPhase =
  | "idle"
  | "checking"
  | "awaiting_signatures"
  | "staging"
  | "publishing"
  | "confirming"
  | "complete"
  | "error"

export type AccountNetworkSettingsOperationKind =
  "save" | "remove" | "retry" | "redistribute" | "reorder" | "refresh" | null

export interface AccountNetworkSettingsOperationView {
  kind: AccountNetworkSettingsOperationKind
  phase: AccountNetworkSettingsOperationPhase
  message: string | null
}

export type AccountNetworkReviewChangedObject =
  | "Read and Publish relay preferences"
  | "Private inbox relay preferences"
  | "Local whole-relay removal policy"

export interface PreparedAccountNetworkSettingsChange {
  summary: {
    signerRequestCount: 0 | 1 | 2
    changedObjects: readonly AccountNetworkReviewChangedObject[]
    warnings: readonly string[]
  }
  /** Execute this exact frozen review at most once. */
  execute: () => Promise<void>
}
