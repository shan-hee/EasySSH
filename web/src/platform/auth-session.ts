import type { AuthStatusResponse } from "@easyssh/app/lib/api/auth"
import { DEFAULT_SYSTEM_CONFIG } from "@easyssh/app/contexts/system-config-context"
import { ownerApi } from "../lib/api/owner"
import { ownerSession } from "./owner-session"

/**
 * 浏览器所有者会话的认证状态。认证状态只负责确认身份与会话，
 * 控制台系统、工作区和登录会话设置由独立 Query 异步加载。
 */
export const authSession = {
  async checkStatus(): Promise<AuthStatusResponse> {
    const status = await ownerApi.status()
    if (!status.authenticated || !status.owner) {
      ownerSession.end()
      // 品牌信息只用于展示，读取失败时沿用默认值，不影响进入登录页。
      const branding = await ownerApi.branding().catch(() => null)
      return {
        need_init: !status.initialized,
        is_authenticated: false,
        system_config: branding ? { ...DEFAULT_SYSTEM_CONFIG, ...branding } : DEFAULT_SYSTEM_CONFIG,
      }
    }

    ownerSession.begin()
    return {
      need_init: false,
      is_authenticated: true,
      user: status.owner,
      session_id: status.session_id,
    }
  },
}
