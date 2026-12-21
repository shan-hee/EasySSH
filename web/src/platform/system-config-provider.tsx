import { useCallback, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { AuthStatusResponse, User } from "@easyssh/app/lib/api/auth"
import { DEFAULT_SYSTEM_CONFIG, SystemConfigContextProvider } from "@easyssh/app/contexts/system-config-context"
import { authStatusQueryKey, authStatusQueryOptions } from "./auth-status-query"
import { systemConfigQueryOptions } from "./system-config-query"
import { ownerSession } from "./owner-session"

interface SystemConfigProviderProps {
  children: ReactNode
}

/** 认证状态与路由加载器共享缓存，系统配置在认证完成后独立加载。 */
export function SystemConfigProvider({ children }: SystemConfigProviderProps) {
  const queryClient = useQueryClient()
  const authQuery = useQuery(authStatusQueryOptions())
  const authStatus = authQuery.data ?? null
  const configQuery = useQuery({
    ...systemConfigQueryOptions(),
    enabled: authStatus?.is_authenticated === true,
  })
  const config = configQuery.data ?? authStatus?.system_config ?? (authStatus ? DEFAULT_SYSTEM_CONFIG : null)

  const refreshAuthStatus = useCallback(async () => {
    await queryClient.fetchQuery({ ...authStatusQueryOptions(), staleTime: 0 })
  }, [queryClient])

  const refreshConfig = useCallback(async () => {
    await queryClient.fetchQuery({ ...systemConfigQueryOptions(), staleTime: 0 })
  }, [queryClient])

  const markLoggedOut = useCallback(() => {
    ownerSession.end()
    // 丢弃前一个账号的业务数据，也取消尚未完成的预取。
    void queryClient.cancelQueries()
    queryClient.removeQueries({ predicate: (entry) => entry.queryKey[0] !== authStatusQueryKey[0] })
    queryClient.setQueryData<AuthStatusResponse>(authStatusQueryKey, (current) => ({
      need_init: current?.need_init ?? false,
      is_authenticated: false,
      system_config: current?.system_config ?? DEFAULT_SYSTEM_CONFIG,
    }))
  }, [queryClient])

  const updateAuthUser = useCallback((user: User) => {
    queryClient.setQueryData<AuthStatusResponse>(authStatusQueryKey, (current) => (
      current?.is_authenticated ? { ...current, user } : current
    ))
  }, [queryClient])

  return (
    <SystemConfigContextProvider value={{ config, isLoading: authQuery.isPending, error: authQuery.error, configError: configQuery.error, refreshAuthStatus, refreshConfig, markLoggedOut, updateAuthUser, authStatus }}>
      {children}
    </SystemConfigContextProvider>
  )
}
