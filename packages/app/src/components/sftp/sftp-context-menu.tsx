import { useWorkspaceAction } from "@/components/ssh-workspace/use-workspace-action"
import { useRef, type ReactNode } from "react"
import { FileText, FolderPlus, FolderUp, RefreshCw, Upload } from "lucide-react"

import { FileActionMenu, type FileAction } from "@/components/sftp/file-action-menu"
import { useWorkspaceSftpTranslator } from "@/components/ssh-workspace/use-workspace-translator"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { cn } from "@/lib/utils"
import type { SftpFileItem } from "@/lib/sftp-file-utils"

export interface SftpContextMenuState {
  fileName?: string
  fileType?: "file" | "directory"
  isBlank?: boolean
  key?: number
}

export type SftpContextMenuFile = Pick<SftpFileItem, "name" | "type" | "size" | "modified" | "permissions">

export interface SftpFileContextMenuProps {
  file: SftpContextMenuFile
  selectedFilesCount: number
  disabled?: boolean
  onOpen?: () => void
  onOpenChange?: (open: boolean) => void
  onAction: (action: FileAction) => void
  children: ReactNode
}

export interface SftpBlankContextMenuProps {
  selectedFilesCount: number
  disabled?: boolean
  onOpenChange?: (open: boolean) => void
  onCreateFolder: () => void
  onCreateFile: () => void
  onUpload: () => void
  onUploadFolder: () => void
  onRefresh: () => void
  children: ReactNode
}

function SftpContextMenuSelectedLabel({ count }: { count: number }) {
  const tSftp = useWorkspaceSftpTranslator()

  if (count <= 1) {
    return null
  }

  return (
    <>
      <ContextMenuLabel className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
        {tSftp("contextSelectedTitle", { count })}
      </ContextMenuLabel>
      <ContextMenuSeparator />
    </>
  )
}

export function SftpBlankContextMenuContent({
  selectedFilesCount,
  onCreateFolder,
  onCreateFile,
  onUpload,
  onUploadFolder,
  onRefresh,
}: Omit<SftpBlankContextMenuProps, "children" | "disabled" | "onOpenChange">) {
  const tSftp = useWorkspaceSftpTranslator()
  const can = useWorkspaceAction()
  const mac = typeof navigator !== "undefined" && navigator.platform.toUpperCase().includes("MAC")
  const pendingCreateActionRef = useRef<(() => void) | null>(null)

  const handleCreateAction = (action: () => void) => {
    pendingCreateActionRef.current = action
  }

  return (
    <ContextMenuContent
      onCloseAutoFocus={(event) => {
        const pendingCreateAction = pendingCreateActionRef.current
        if (!pendingCreateAction) {
          return
        }

        event.preventDefault()
        pendingCreateActionRef.current = null
        pendingCreateAction()
      }}
      className={cn(
        "min-w-52"
      )}
    >
      <SftpContextMenuSelectedLabel count={selectedFilesCount} />

      <ContextMenuItem disabled={!can("files.write")} onSelect={() => handleCreateAction(onCreateFolder)}>
        <FolderPlus className="h-4 w-4" />
        <span>{tSftp("contextNewFolder")}</span>
        <ContextMenuShortcut>{mac ? "⌘⇧N" : "Ctrl+Shift+N"}</ContextMenuShortcut>
      </ContextMenuItem>

      <ContextMenuItem disabled={!can("files.write")} onSelect={() => handleCreateAction(onCreateFile)}>
        <FileText className="h-4 w-4" />
        <span>{tSftp("contextNewFile")}</span>
        <ContextMenuShortcut>{mac ? "⌘N" : "Ctrl+N"}</ContextMenuShortcut>
      </ContextMenuItem>

      <ContextMenuItem disabled={!can("files.upload")} onSelect={onUpload}>
        <Upload className="h-4 w-4" />
        <span>{tSftp("contextUploadFile")}</span>
        <ContextMenuShortcut>{mac ? "⌘U" : "Ctrl+U"}</ContextMenuShortcut>
      </ContextMenuItem>

      {/* 文件夹上传会创建目录，需要写入权限 */}
      <ContextMenuItem disabled={!can("files.upload") || !can("files.write")} onSelect={onUploadFolder}>
        <FolderUp className="h-4 w-4" />
        <span>{tSftp("contextUploadFolder")}</span>
      </ContextMenuItem>

      <ContextMenuItem onSelect={onRefresh}>
        <RefreshCw className="h-4 w-4" />
        <span>{tSftp("contextRefresh")}</span>
        <ContextMenuShortcut>{mac ? "⌘R" : "Ctrl+R"}</ContextMenuShortcut>
      </ContextMenuItem>
    </ContextMenuContent>
  )
}

export function SftpFileContextMenuContent({
  file,
  selectedFilesCount,
  onAction,
}: Pick<SftpFileContextMenuProps, "file" | "selectedFilesCount" | "onAction">) {
  return (
    <ContextMenuContent
      className={cn(
        "min-w-52"
      )}
    >
      <SftpContextMenuSelectedLabel count={selectedFilesCount} />
      <FileActionMenu
        file={file}
        mode="context"
        selectedFilesCount={selectedFilesCount}
        onAction={onAction}
      />
    </ContextMenuContent>
  )
}

export function SftpBlankContextMenu({
  selectedFilesCount,
  disabled = false,
  onOpenChange,
  onCreateFolder,
  onCreateFile,
  onUpload,
  onUploadFolder,
  onRefresh,
  children,
}: SftpBlankContextMenuProps) {
  return (
    <ContextMenu modal={false} onOpenChange={onOpenChange}>
      <ContextMenuTrigger asChild disabled={disabled}>
        {children}
      </ContextMenuTrigger>
      <SftpBlankContextMenuContent
        selectedFilesCount={selectedFilesCount}
        onCreateFolder={onCreateFolder}
        onCreateFile={onCreateFile}
        onUpload={onUpload}
        onUploadFolder={onUploadFolder}
        onRefresh={onRefresh}
      />
    </ContextMenu>
  )
}

export function SftpFileContextMenu({
  file,
  selectedFilesCount,
  disabled = false,
  onOpen,
  onOpenChange,
  onAction,
  children,
}: SftpFileContextMenuProps) {
  return (
    <ContextMenu
      modal={false}
      onOpenChange={(open) => {
        if (open) {
          onOpen?.()
        }
        onOpenChange?.(open)
      }}
    >
      <ContextMenuTrigger
        asChild
        disabled={disabled}
        onContextMenu={(event) => {
          event.stopPropagation()
        }}
      >
        {children}
      </ContextMenuTrigger>
      <SftpFileContextMenuContent
        file={file}
        selectedFilesCount={selectedFilesCount}
        onAction={onAction}
      />
    </ContextMenu>
  )
}
