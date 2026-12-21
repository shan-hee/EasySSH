import { useWorkspaceAction } from "@/components/ssh-workspace/use-workspace-action"

import {
  Download,
  Trash2,
  Eye,
  Edit,
  FileText,
} from "lucide-react"
import type { ReactNode } from "react"
import { useWorkspaceSftpTranslator } from "@/components/ssh-workspace/use-workspace-translator"
import { cn } from "@/lib/utils"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "@/components/ui/context-menu"

interface FileItem {
  name: string
  type: "file" | "directory"
  size: string
  modified: string
  permissions: string
}

export type FileAction =
  | "open"
  | "download"
  | "rename"
  | "chmod"
  | "delete"

interface FileActionMenuProps {
  file: FileItem
  mode: "dropdown" | "context"
  selectedFilesCount?: number
  onAction: (action: FileAction) => void
}

type FileActionMenuItemProps = {
  mode: "dropdown" | "context"
  allowed?: boolean
  className: string
  variant?: "default" | "destructive"
  onClick: () => void
  children: ReactNode
}

function FileActionMenuItem({
  allowed = true,
  mode,
  className,
  variant = "default",
  onClick,
  children,
}: FileActionMenuItemProps) {
  if (!allowed) return null
  return mode === "dropdown" ? (
    <DropdownMenuItem className={className} variant={variant} onSelect={onClick}>
      {children}
    </DropdownMenuItem>
  ) : (
    <ContextMenuItem className={className} variant={variant} onSelect={onClick}>
      {children}
    </ContextMenuItem>
  )
}

function FileActionMenuSeparator({ mode, className }: { mode: "dropdown" | "context"; className: string }) {
  return mode === "dropdown" ? (
    <DropdownMenuSeparator className={className} />
  ) : (
    <ContextMenuSeparator className={className} />
  )
}

function KeyboardShortcut({ mode, children }: { mode: "dropdown" | "context"; children: string }) {
  if (mode === "context") {
    return <ContextMenuShortcut>{children}</ContextMenuShortcut>
  }

  return <span className="ml-auto text-xs text-muted-foreground">{children}</span>
}

/**
 * 统一的文件操作菜单组件
 * 支持两种渲染模式：dropdown（行操作列）和 context（右键菜单）
 */
export function FileActionMenu({
  file,
  mode,
  selectedFilesCount = 0,
  onAction,
}: FileActionMenuProps) {
  const t = useWorkspaceSftpTranslator()
  const can = useWorkspaceAction()
  const isMultiSelect = mode === "context" && selectedFilesCount > 1
  const isSingleSelect = selectedFilesCount === 1

  // 通用样式
  const itemClassName = mode === "dropdown"
    ? cn("focus:bg-accent focus:text-accent-foreground")
    : cn("")

  const separatorClassName = mode === "dropdown"
    ? cn("bg-border")
    : cn("")

  return (
    <>
      {/* 打开/编辑 */}
      <FileActionMenuItem
        mode={mode}
        className={itemClassName}
        allowed={can(file.type === "directory" ? "files.list" : "files.read")}
        onClick={() => onAction("open")}
      >
        <Eye className="size-4" />
        <span className="flex-1">
          {file.type === "directory" ? t("contextOpen") : t("contextEdit")}
        </span>
        <KeyboardShortcut mode={mode}>⏎</KeyboardShortcut>
      </FileActionMenuItem>

      {/* 下载：文件管理器只保留推荐下载路径，其他方案移动到传输任务页 */}
      {file.type === "file" || file.type === "directory" ? (
        <FileActionMenuItem
          mode={mode}
          className={itemClassName}
          allowed={can("files.download")}
        onClick={() => onAction("download")}
        >
          <Download className="size-4" />
          <span className="flex-1">{isMultiSelect ? t("downloadSelection", { count: selectedFilesCount }) : t("actionDownload")}</span>
          <KeyboardShortcut mode={mode}>{typeof navigator !== "undefined" && navigator.platform.toUpperCase().includes("MAC") ? "⌘D" : "Ctrl+D"}</KeyboardShortcut>
        </FileActionMenuItem>
      ) : (
        null
      )}

      <FileActionMenuSeparator mode={mode} className={separatorClassName} />

      {/* 重命名 - 右键菜单仅单选时显示 */}
      {(mode === "dropdown" || isSingleSelect || selectedFilesCount === 0) && (
        <FileActionMenuItem
          mode={mode}
          className={itemClassName}
          allowed={can("files.write")}
        onClick={() => onAction("rename")}
        >
          <Edit className="size-4" />
          <span className="flex-1">{t("actionRename")}</span>
          <KeyboardShortcut mode={mode}>F2</KeyboardShortcut>
        </FileActionMenuItem>
      )}

      {/* 修改权限 - 右键菜单仅单选时显示 */}
      {(mode === "dropdown" || isSingleSelect || selectedFilesCount === 0) && (
        <FileActionMenuItem
          mode={mode}
          className={itemClassName}
          allowed={can("files.write")}
        onClick={() => onAction("chmod")}
        >
          <FileText className="size-4" />
          <span className="flex-1">{t("actionChangePermissions")}</span>
        </FileActionMenuItem>
      )}

      <FileActionMenuSeparator mode={mode} className={separatorClassName} />

      {/* 删除 */}
      <FileActionMenuItem
        mode={mode}
        className=""
        variant="destructive"
        allowed={can("files.delete")}
        onClick={() => onAction("delete")}
      >
        <Trash2 className="size-4" />
        <span className="flex-1">
          {isMultiSelect
            ? t("actionDeleteMulti", { count: selectedFilesCount })
            : t("actionDeleteSingle")}
        </span>
        <KeyboardShortcut mode={mode}>⌫</KeyboardShortcut>
      </FileActionMenuItem>
    </>
  )
}
