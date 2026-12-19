import { queryOptions } from "@tanstack/react-query"
import { settingsApi } from "@easyssh/app/lib/api/settings"

export const systemConfigQueryKey = ["system-config"] as const

/** 控制台配置独立于认证状态加载，避免登录流程等待业务配置。 */
export function systemConfigQueryOptions() {
  return queryOptions({
    queryKey: systemConfigQueryKey,
    queryFn: async () => {
      const [system, workspace, loginSession] = await Promise.all([
        settingsApi.getSystemConfig(),
        settingsApi.getWorkspaceConfig(),
        settingsApi.getLoginSessionConfig(),
      ])
      return { ...system, tab_session: { ...workspace, ...loginSession } }
    },
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}
