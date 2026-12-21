import { apiFetch } from "@/lib/api-client"

export interface InboxNotification {
  id: string
  event_type: string
  severity: "info" | "success" | "warning" | "error"
  title: string
  message: string
  source_type?: string
  source_id?: string
  action_url?: string
  data_json?: string
  server_name?: string
  read_at?: string
  created_at: string
}

export interface InboxNotificationListResponse {
  notifications: InboxNotification[]
  unread_count: number
  total: number
  page: number
  page_size: number
  total_pages: number
}

function notificationServerName(dataJson?: string): string | undefined {
  if (!dataJson) return undefined
  try {
    const data = JSON.parse(dataJson) as { server_name?: unknown }
    return typeof data.server_name === "string" && data.server_name.trim() ? data.server_name : undefined
  } catch {
    return undefined
  }
}

export const inboxNotificationsApi = {
  async list(params: { unread?: boolean; page?: number; page_size?: number } = {}) {
    const query = new URLSearchParams()
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) query.set(key, String(value))
    })
    const response = await apiFetch<InboxNotificationListResponse>(`/notifications${query.size ? `?${query}` : ""}`)
    return {
      ...response,
      notifications: response.notifications.map((item) => ({ ...item, server_name: notificationServerName(item.data_json) })),
    }
  },
  markRead(id: string) {
    return apiFetch(`/notifications/${id}/read`, { method: "POST" })
  },
  markAllRead() {
    return apiFetch("/notifications/read-all", { method: "POST" })
  },
  remove(id: string) {
    return apiFetch(`/notifications/${id}`, { method: "DELETE" })
  },
  clearRead() {
    return apiFetch("/notifications/read", { method: "DELETE" })
  },
}
