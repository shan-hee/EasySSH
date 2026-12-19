/** 页面使用共享工作区外框时，需要让外框阴影穿过侧边栏边界自然衰减。 */
export function isWorkspaceFrameRoute(pathname: string) {
  const normalizedPath = pathname.replace(/\/+$/, "") || "/"
  return normalizedPath === "/dashboard" ||
    normalizedPath === "/dashboard/terminal" ||
    normalizedPath.startsWith("/dashboard/terminal/")
}
