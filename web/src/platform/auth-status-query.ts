import { queryOptions, type QueryClient } from "@tanstack/react-query"
import type { AuthStatusResponse } from "@easyssh/app/lib/api/auth"
import { authSession } from "./auth-session"

export const authStatusQueryKey = ["auth-status"] as const

// 路由和 Provider 共用 Query 的缓存及进行中的请求。
export function authStatusQueryOptions() {
  return queryOptions({
    queryKey: authStatusQueryKey,
    queryFn: async ({ client }) => {
      const status = await authSession.checkStatus()
      const previous = client.getQueryData<AuthStatusResponse>(authStatusQueryKey)
      if (previous?.user?.id !== status.user?.id) {
        const otherQueries = { predicate: (query: { queryKey: readonly unknown[] }) => query.queryKey[0] !== authStatusQueryKey[0] }
        await client.cancelQueries(otherQueries)
        client.removeQueries(otherQueries)
      }
      return status
    },
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}

/** 登录或初始化接口已经返回了完整的所有者资料，直接同步认证缓存。 */
export function setAuthenticatedAuthStatus(
  queryClient: QueryClient,
  status: Pick<AuthStatusResponse, "user" | "session_id"> & { user: NonNullable<AuthStatusResponse["user"]> },
) {
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] !== authStatusQueryKey[0],
  })
  queryClient.setQueryData<AuthStatusResponse>(authStatusQueryKey, {
    need_init: false,
    is_authenticated: true,
    user: status.user,
    session_id: status.session_id,
  })
}
