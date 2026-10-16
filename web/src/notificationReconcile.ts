export type NotificationReadResult = {
  id?: string
  notificationId?: string
  readAt?: string | Date | null
}

export type NotificationReadSnapshot = {
  unreadCount?: number
  notifications?: Array<{ id: string; readAt?: string | Date | null }>
}

export function singleNotificationReadCommitted(result: NotificationReadResult, id: string) {
  const resultId = result.notificationId ?? result.id
  return Boolean(result.readAt) && (resultId == null || resultId === id)
}

export function allNotificationsRead(snapshot: NotificationReadSnapshot) {
  return snapshot.unreadCount === 0
}
