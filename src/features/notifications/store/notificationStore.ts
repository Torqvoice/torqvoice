import { create } from 'zustand'

export type Notification = {
  id: string
  type: string
  title: string
  message: string
  entityType: string
  entityId: string
  entityUrl: string
  read: boolean
  organizationId: string
  createdAt: string | Date
}

type NotificationState = {
  notifications: Notification[]
  unreadCount: number
  isConnected: boolean
  isPanelOpen: boolean
  setNotifications: (notifications: Notification[], unreadCount: number) => void
  addNotification: (notification: Notification) => void
  markRead: (id: string) => void
  markAllRead: () => void
  removeNotification: (id: string) => void
  restoreNotification: (notification: Notification) => void
  clearAll: () => void
  setConnected: (connected: boolean) => void
  setPanelOpen: (open: boolean) => void
}

export const useNotificationStore = create<NotificationState>((set) => ({
  notifications: [],
  unreadCount: 0,
  isConnected: false,
  isPanelOpen: false,
  setNotifications: (notifications, unreadCount) => set({ notifications, unreadCount }),
  addNotification: (notification) =>
    set((state) => {
      // Dedupe by id: a reconnect race or a double-delivered broadcast must
      // never show (or count) the same notification twice.
      if (state.notifications.some((n) => n.id === notification.id)) {
        return state
      }
      return {
        notifications: [notification, ...state.notifications].slice(0, 50),
        unreadCount: state.unreadCount + 1,
      }
    }),
  markRead: (id) =>
    set((state) => ({
      notifications: state.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
      unreadCount: Math.max(
        0,
        state.unreadCount - (state.notifications.find((n) => n.id === id && !n.read) ? 1 : 0)
      ),
    })),
  markAllRead: () =>
    set((state) => ({
      notifications: state.notifications.map((n) => ({ ...n, read: true })),
      unreadCount: 0,
    })),
  removeNotification: (id) =>
    set((state) => {
      const target = state.notifications.find((n) => n.id === id)
      return {
        notifications: state.notifications.filter((n) => n.id !== id),
        unreadCount: Math.max(0, state.unreadCount - (target && !target.read ? 1 : 0)),
      }
    }),
  // Puts back a notification whose delete did not go through. The feed is
  // newest first, so it goes back by its date rather than by the place it
  // had: others can have arrived or gone while the request was out.
  restoreNotification: (notification) =>
    set((state) => {
      if (state.notifications.some((n) => n.id === notification.id)) return state
      const createdAt = new Date(notification.createdAt).getTime()
      const older = state.notifications.findIndex(
        (n) => new Date(n.createdAt).getTime() < createdAt
      )
      const notifications = [...state.notifications]
      notifications.splice(older === -1 ? notifications.length : older, 0, notification)
      return {
        notifications,
        unreadCount: state.unreadCount + (notification.read ? 0 : 1),
      }
    }),
  clearAll: () => set({ notifications: [], unreadCount: 0 }),
  setConnected: (isConnected) => set({ isConnected }),
  setPanelOpen: (isPanelOpen) => set({ isPanelOpen }),
}))

/**
 * Runs `onNew` with each notification that arrives from here on.
 *
 * The list is cut at fifty, so in a workshop that has been running for a while
 * it stops growing: what is new is told by the notification at the top, never
 * by how many there are.
 */
export function onNewNotification(onNew: (notification: Notification) => void) {
  return useNotificationStore.subscribe((state, previous) => {
    const latest = state.notifications[0]
    if (!latest || previous.notifications.some((n) => n.id === latest.id)) return
    onNew(latest)
  })
}
