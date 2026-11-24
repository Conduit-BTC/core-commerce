import { getCommerceInbox } from "./commerce-inbox"

export function subscribeUnreadDirectMessageCount(
  principalPubkey: string,
  observer: { onChange(count: number): void; onError(error: unknown): void }
): () => void {
  try {
    const owner = getCommerceInbox(principalPubkey)
    const changed = () => {
      const snapshot = owner.getSnapshot()
      observer.onChange(
        snapshot.directMessages.filter(
          (message) =>
            message.senderPubkey !== principalPubkey &&
            snapshot.unreadIds.has(message.id)
        ).length
      )
    }
    const stop = owner.subscribe(changed)
    void owner.initialize().then(changed, observer.onError)
    return stop
  } catch (error) {
    observer.onError(error)
    return () => {}
  }
}
