import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useQueryClient } from "@easyssh/app/providers/query-provider"
import { Window } from "@wailsio/runtime"
import { useTranslation } from "react-i18next"
import { toast } from "@easyssh/app/desktop"
import { preloadNamespaces } from "@easyssh/app/i18n"
import { getErrorMessage } from "@easyssh/app/lib/error-utils"
import { queryKeys } from "@easyssh/app/lib/query-keys"
import {
  DESKTOP_MCP_EVENTS,
  desktopMCPApi,
  subscribeDesktopMCPEvent,
  type DesktopMCPApprovalRequest,
  type DesktopMCPFocusApprovalsEvent,
  type MCPApprovalDecision,
} from "../adapters/desktop-mcp-api"
import { MCPApprovalDialog } from "./mcp-approval-dialog"

export interface DesktopMCPApprovalContextValue {
  requests: DesktopMCPApprovalRequest[]
  pendingCount: number
  dialogOpen: boolean
  selectedRequestId: string | null
  submittingId: string | null
  openApprovals: (requestId?: string) => void
  deferApprovals: () => void
  selectRequest: (requestId: string) => void
  dismissResolvedRequest: (requestId: string) => void
  submitDecision: (requestId: string, decision: MCPApprovalDecision) => Promise<void>
}

const DesktopMCPApprovalContext = createContext<DesktopMCPApprovalContextValue | null>(null)

function isDecisionStatus(status: DesktopMCPApprovalRequest["status"]) {
  return (
    status === "approved_once" ||
    status === "approved_session" ||
    status === "denied"
  )
}

function bringWindowToFront() {
  void Window.UnMinimise().catch(() => {})
  void Window.Show().catch(() => {})
  void Window.Focus().catch(() => {})
}

export function DesktopMCPApprovalProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation("desktopMcp", { useSuspense: false })
  const queryClient = useQueryClient()

  const [requests, setRequests] = useState<DesktopMCPApprovalRequest[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null)
  const [submittingId, setSubmittingId] = useState<string | null>(null)

  const deferredRef = useRef(false)
  const dialogOpenRef = useRef(false)
  const selectedIdRef = useRef<string | null>(null)

  useEffect(() => {
    dialogOpenRef.current = dialogOpen
  }, [dialogOpen])

  useEffect(() => {
    selectedIdRef.current = selectedRequestId
  }, [selectedRequestId])

  const syncPendingFromBackend = useCallback(async (forceOpen = false, targetId?: string) => {
    try {
      const list = (await desktopMCPApi.listPendingApprovals()) ?? []
      setRequests((current) => {
        const incomingById = new Map(list.map((item) => [item.id, item]))
        // Preserve a timed_out/canceled item ONLY if the user is actively viewing it in the dialog.
        const keptResolved = current.filter(
          (item) =>
            !incomingById.has(item.id) &&
            dialogOpenRef.current &&
            selectedIdRef.current === item.id &&
            (item.status === "timed_out" || item.status === "canceled"),
        )
        return [...list, ...keptResolved]
      })

      if (targetId && list.some((item) => item.id === targetId)) {
        setSelectedRequestId(targetId)
      } else if (list.length > 0 && (!selectedIdRef.current || !list.some((item) => item.id === selectedIdRef.current))) {
        setSelectedRequestId(list[0].id)
      }

      if (list.length > 0 && (forceOpen || !deferredRef.current)) {
        deferredRef.current = false
        setDialogOpen(true)
      }
    } catch {
      // Backend MCP service may not be registered or enabled yet; keep quiet.
    }
  }, [])

  // Preload desktopMcp translations & hydrate pending approvals on app startup.
  useEffect(() => {
    void preloadNamespaces(["desktopMcp"]).catch(() => {})
    void syncPendingFromBackend(false)
  }, [syncPendingFromBackend])

  // Subscribe to Wails MCP approval lifecycle events.
  useEffect(() => {
    const unsubRequested = subscribeDesktopMCPEvent<DesktopMCPApprovalRequest>(
      DESKTOP_MCP_EVENTS.approvalRequested,
      (incoming) => {
        if (!incoming?.id) return
        void preloadNamespaces(["desktopMcp"]).catch(() => {})
        setRequests((current) => {
          const exists = current.some((item) => item.id === incoming.id)
          const next = exists
            ? current.map((item) => (item.id === incoming.id ? incoming : item))
            : [...current, incoming]
          return next
        })
        setSelectedRequestId((current) => current ?? incoming.id)
        // Always surface the dialog when a fresh approval arrives.
        deferredRef.current = false
        setDialogOpen(true)
        void queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.status })
      },
    )

    const handleUpdateOrResolve = (updated: DesktopMCPApprovalRequest) => {
      if (!updated?.id) return
      setRequests((current) => {
        const viewingThis = dialogOpenRef.current && selectedIdRef.current === updated.id
        // If user/another surface decided it, remove from queue cleanly.
        if (isDecisionStatus(updated.status)) {
          return current.filter((item) => item.id !== updated.id)
        }
        // If timed_out or canceled while the user is actively viewing it, show inline terminal banner.
        if ((updated.status === "timed_out" || updated.status === "canceled") && viewingThis) {
          return current.map((item) => (item.id === updated.id ? updated : item))
        }
        // Otherwise prune non-pending items.
        if (updated.status !== "pending") {
          return current.filter((item) => item.id !== updated.id)
        }
        return current.some((item) => item.id === updated.id)
          ? current.map((item) => (item.id === updated.id ? updated : item))
          : [...current, updated]
      })
      void queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.status })
    }

    const unsubUpdated = subscribeDesktopMCPEvent<DesktopMCPApprovalRequest>(
      DESKTOP_MCP_EVENTS.approvalUpdated,
      handleUpdateOrResolve,
    )
    const unsubResolved = subscribeDesktopMCPEvent<DesktopMCPApprovalRequest>(
      DESKTOP_MCP_EVENTS.approvalResolved,
      handleUpdateOrResolve,
    )

    // Emitted by backend when the user clicks a tray notification or tray menu item.
    const unsubFocus = subscribeDesktopMCPEvent<DesktopMCPFocusApprovalsEvent>(
      DESKTOP_MCP_EVENTS.focusApprovals,
      (payload) => {
        bringWindowToFront()
        deferredRef.current = false
        void syncPendingFromBackend(true, payload?.request_id)
      },
    )

    return () => {
      unsubRequested()
      unsubUpdated()
      unsubResolved()
      unsubFocus()
    }
  }, [queryClient, syncPendingFromBackend])

  // Re-sync pending approvals when restoring window from tray / regaining visibility.
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void syncPendingFromBackend(false)
      }
    }
    const handleFocus = () => {
      void syncPendingFromBackend(false)
    }
    document.addEventListener("visibilitychange", handleVisibility)
    window.addEventListener("focus", handleFocus)
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility)
      window.removeEventListener("focus", handleFocus)
    }
  }, [syncPendingFromBackend])

  // Keep selectedRequestId valid and close dialog automatically when queue empties.
  useEffect(() => {
    if (requests.length === 0) {
      setSelectedRequestId(null)
      setDialogOpen(false)
      deferredRef.current = false
      return
    }
    if (!selectedRequestId || !requests.some((item) => item.id === selectedRequestId)) {
      const firstPending = requests.find((item) => item.status === "pending")
      setSelectedRequestId((firstPending ?? requests[0]).id)
    }
  }, [requests, selectedRequestId])

  const openApprovals = useCallback(
    (requestId?: string) => {
      deferredRef.current = false
      if (requestId) {
        setSelectedRequestId(requestId)
      }
      setDialogOpen(true)
      void syncPendingFromBackend(true, requestId)
    },
    [syncPendingFromBackend],
  )

  const deferApprovals = useCallback(() => {
    deferredRef.current = true
    setDialogOpen(false)
    // Prune any already-resolved banners when closing.
    setRequests((current) => current.filter((item) => item.status === "pending"))
  }, [])

  const dismissResolvedRequest = useCallback((requestId: string) => {
    setRequests((current) => {
      const remaining = current.filter((item) => item.id !== requestId)
      if (remaining.length === 0) {
        setDialogOpen(false)
      } else {
        const nextPending = remaining.find((item) => item.status === "pending") ?? remaining[0]
        setSelectedRequestId(nextPending.id)
      }
      return remaining
    })
  }, [])

  const submitDecision = useCallback(
    async (requestId: string, decision: MCPApprovalDecision) => {
      if (submittingId) return
      const target = requests.find((item) => item.id === requestId)
      setSubmittingId(requestId)
      try {
        await desktopMCPApi.respondApproval({
          request_id: requestId,
          decision,
        })
        setRequests((current) => {
          const remaining = current.filter((item) => item.id !== requestId)
          if (remaining.length === 0) {
            setDialogOpen(false)
            deferredRef.current = false
          } else {
            const nextPending = remaining.find((item) => item.status === "pending") ?? remaining[0]
            setSelectedRequestId(nextPending.id)
          }
          return remaining
        })
        if (target) {
          if (decision === "deny") {
            toast.info(t("approval.toasts.denied", { client: target.client_name }))
          } else if (decision === "allow_session") {
            toast.success(t("approval.toasts.allowedSession", { client: target.client_name }))
          } else {
            toast.success(t("approval.toasts.allowedOnce"))
          }
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.status }),
          queryClient.invalidateQueries({ queryKey: ["desktop-mcp", "tasks"] }),
          queryClient.invalidateQueries({ queryKey: ["desktop-mcp", "logs"] }),
        ])
      } catch (error) {
        toast.error(getErrorMessage(error, t("approval.toasts.submitFailed")))
        void syncPendingFromBackend(true)
      } finally {
        setSubmittingId(null)
      }
    },
    [queryClient, requests, submittingId, syncPendingFromBackend, t],
  )

  const pendingCount = useMemo(
    () => requests.filter((item) => item.status === "pending").length,
    [requests],
  )

  const value = useMemo<DesktopMCPApprovalContextValue>(
    () => ({
      requests,
      pendingCount,
      dialogOpen,
      selectedRequestId,
      submittingId,
      openApprovals,
      deferApprovals,
      selectRequest: setSelectedRequestId,
      dismissResolvedRequest,
      submitDecision,
    }),
    [
      deferApprovals,
      dialogOpen,
      dismissResolvedRequest,
      openApprovals,
      pendingCount,
      requests,
      selectedRequestId,
      submitDecision,
      submittingId,
    ],
  )

  return (
    <DesktopMCPApprovalContext.Provider value={value}>
      {children}
      <MCPApprovalDialog />
    </DesktopMCPApprovalContext.Provider>
  )
}

export function useDesktopMCPApprovals() {
  const ctx = useContext(DesktopMCPApprovalContext)
  if (!ctx) {
    throw new Error("useDesktopMCPApprovals must be used within DesktopMCPApprovalProvider")
  }
  return ctx
}

export function useOptionalDesktopMCPApprovals() {
  return useContext(DesktopMCPApprovalContext)
}
