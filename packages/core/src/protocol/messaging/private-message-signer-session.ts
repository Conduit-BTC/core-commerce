export function assertPrivateMessageSignerSessionCurrent(
  shouldContinue: (() => boolean) | undefined
): void {
  if (shouldContinue?.() === false) {
    throw new Error("Private message signer session changed.")
  }
}
