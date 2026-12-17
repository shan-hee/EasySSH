import { ListScroll } from "@/components/ui/scroll-area"
import { MoreHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useWorkspaceSftpTranslator } from "@/components/ssh-workspace/use-workspace-translator"
import { FileActionMenu, type FileAction } from "./file-action-menu"
import type { SftpFileItem } from "@/lib/sftp-file-utils"

export type SftpFileActionDropdownFile = Pick<SftpFileItem, "name" | "type" | "size" | "modified" | "permissions">

export interface SftpFileActionDropdownProps {
  file: SftpFileActionDropdownFile
  onAction: (action: FileAction) => void
}

/** A row menu always acts on this one file. Multi-selection has its own toolbar. */
export function SftpFileActionDropdown({ file, onAction }: SftpFileActionDropdownProps) {
  const t = useWorkspaceSftpTranslator()
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" title={t("columnActions")} aria-label={t("fileActions", { name: file.name })}
          className="text-muted-foreground pointer-coarse:size-9">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <ListScroll className="max-h-40" contentClassName="space-y-1 px-2 py-1.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          <p className="font-medium text-foreground">{file.name}</p>
          <p className="tabular-nums">{file.type === "directory" ? t("itemTypeFolder") : file.size} · {file.modified}</p>
          <p className="font-mono">{file.permissions}</p>
        </ListScroll>
        <DropdownMenuSeparator />
        <FileActionMenu file={file} mode="dropdown" onAction={onAction} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
