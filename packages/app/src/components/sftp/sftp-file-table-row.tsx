import type { RegisterSftpDragItem } from "./use-sftp-drag-drop-controller"

import type { FocusEvent, KeyboardEvent, MouseEvent, Ref, RefObject } from "react"
import { useEffect, useRef } from "react"
import { Checkbox } from "@/components/ui/checkbox"
import { useWorkspaceSftpTranslator } from "@/components/ssh-workspace/use-workspace-translator"
import { Input } from "@/components/ui/input"
import { TableCell, TableRow } from "@/components/ui/table"
import { SftpFileActionDropdown } from "@/components/sftp/sftp-file-action-dropdown"
import { SftpFileContextMenu } from "@/components/sftp/sftp-context-menu"
import { renderSftpFileListIcon } from "@/components/sftp/sftp-file-icons"
import type { FileAction } from "@/components/sftp/file-action-menu"
import { cn } from "@/lib/utils"
import type { SftpFileItem } from "@/lib/sftp-file-utils"

export type SftpFileTableRowItem = Pick<SftpFileItem, "name" | "type" | "size" | "modified" | "permissions">

export interface SftpFileTableRowProps {
  registerDragItem: RegisterSftpDragItem
  file: SftpFileTableRowItem
  dataIndex?: number
  measureElement?: Ref<HTMLTableRowElement>
  multi: boolean
  isSelected: boolean
  isEditing: boolean
  isDraggedOver: boolean
  isDragged: boolean
  editingFileName: string
  editInputRef: RefObject<HTMLInputElement | null>
  selectedFilesCount: number
  onEditingFileNameChange: (value: string) => void
  onFinishRename: () => void
  onCancelRename: () => void
  onRenameBlur: (event: FocusEvent<HTMLInputElement>) => void
  onToggle: () => void
  onSelect: (fileName: string, event: MouseEvent<HTMLTableRowElement>) => void
  onDoubleClick: (fileName: string, fileType: "file" | "directory") => void
  onOpenContextMenu: (fileName: string, fileType: "file" | "directory") => void
  onCloseContextMenu: () => void
  onAction: (file: SftpFileTableRowItem, action: FileAction) => void
  onContextAction: (action: FileAction) => void
}

export function SftpFileTableRow({
  registerDragItem,
  file,
  dataIndex,
  measureElement,
  multi,
  isSelected,
  isEditing,
  isDraggedOver,
  isDragged,
  editingFileName,
  editInputRef,
  selectedFilesCount,
  onEditingFileNameChange,
  onFinishRename,
  onCancelRename,
  onRenameBlur,
  onSelect,
  onToggle,
  onDoubleClick,
  onOpenContextMenu,
  onCloseContextMenu,
  onAction,
  onContextAction,
}: SftpFileTableRowProps) {
  const t = useWorkspaceSftpTranslator()
  const dragRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (dragRef.current && !isEditing) return registerDragItem(dragRef.current, file.name)
  }, [registerDragItem, file.name, isEditing])

  const handleRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === "Enter") {
      onFinishRename()
    } else if (event.key === "Escape") {
      onCancelRename()
    }
  }

  const tableRow = (
    <TableRow
      key={file.name}
      data-sftp-file-item={file.type}
      data-selected={isSelected || (isDraggedOver && file.type === "directory") ? "true" : undefined}
      data-index={dataIndex}
      aria-selected={isSelected}
      ref={element => {
        dragRef.current = element
        if (typeof measureElement === "function") return measureElement(element)
        if (measureElement) measureElement.current = element
      }}
      className={cn(
        "cursor-pointer transition-colors duration-150 motion-reduce:transition-none hover:bg-table-row-hover focus-within:bg-table-row-hover",
        (isSelected || (isDraggedOver && file.type === "directory")) && "bg-table-row-selected hover:bg-table-row-selected focus-within:bg-table-row-selected",
        isDraggedOver && "outline-2 -outline-offset-2 outline-primary",
        isDragged && "opacity-50",
      )}
      onMouseDown={(event) => {
        if (isEditing) {
          event.stopPropagation()
          return
        }
        onSelect(file.name, event)
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={() => { if (!isEditing) onDoubleClick(file.name, file.type) }}
    >
      <TableCell>
        <div className="flex min-w-0 items-center gap-2">
          {multi && <Checkbox checked={isSelected} disabled={isEditing} onCheckedChange={onToggle}
            aria-label={t("toggleFile", { name: file.name })} className="shrink-0 pointer-coarse:size-5"
            onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} />}
          {renderSftpFileListIcon(file)}
          {isEditing ? (
            <Input
              ref={editInputRef}
              aria-label={t("actionRename")}
              value={editingFileName}
              onChange={(event) => onEditingFileNameChange(event.target.value)}
              onKeyDown={handleRenameKeyDown}
              onBlur={onRenameBlur}
              onClick={(event) => event.stopPropagation()}
              className="h-7 min-w-0 flex-1 bg-background px-2 text-sm text-foreground"
            />
          ) : (
            <button type="button" className="min-w-0 truncate rounded text-left text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              title={file.name}
              onClick={event => { if (event.detail === 0 || window.matchMedia("(pointer: coarse)").matches) onDoubleClick(file.name, file.type) }}
              onDoubleClick={event => { if (window.matchMedia("(pointer: coarse)").matches) event.stopPropagation() }}>
              {file.name}
            </button>
          )}
        </div>
      </TableCell>

      <TableCell className="text-right" title={file.size}>
        <span className="block truncate text-xs tabular-nums text-muted-foreground">
          {file.type === "directory" ? "—" : file.size || "—"}
        </span>
      </TableCell>

      <TableCell>
        <span title={file.modified || undefined} className="block truncate text-xs tabular-nums text-muted-foreground">
          {file.modified || "—"}
        </span>
      </TableCell>

      <TableCell>
        <span title={file.permissions || undefined} className="block truncate font-mono text-xs text-muted-foreground">
          {file.permissions || "—"}
        </span>
      </TableCell>

      <TableCell
        className="text-right"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <SftpFileActionDropdown
          file={file}
          onAction={(action) => onAction(file, action)}
        />
      </TableCell>
    </TableRow>
  )

  if (isEditing) {
    return tableRow
  }

  return (
    <SftpFileContextMenu
      file={file}
      selectedFilesCount={selectedFilesCount}
      onOpen={() => onOpenContextMenu(file.name, file.type)}
      onOpenChange={(open) => {
        if (!open) {
          onCloseContextMenu()
        }
      }}
      onAction={onContextAction}
    >
      {tableRow}
    </SftpFileContextMenu>
  )
}
