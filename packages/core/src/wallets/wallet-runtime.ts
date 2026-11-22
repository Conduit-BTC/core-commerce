export type WalletRuntimeState =
  | { status: "locked" | "connecting"; balanceMsats: null; error: null }
  | { status: "ready"; balanceMsats: number | null; error: null }
  | {
      status: "unavailable" | "error"
      balanceMsats: number | null
      error: string
    }

export function lockedWalletRuntime(): WalletRuntimeState {
  return { status: "locked", balanceMsats: null, error: null }
}
