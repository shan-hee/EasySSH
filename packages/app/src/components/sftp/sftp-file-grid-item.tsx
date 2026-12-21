import type { RegisterSftpDragItem } from "./use-sftp-drag-drop-controller"

import type { FocusEvent, KeyboardEvent, MouseEvent, RefObject } from "react"
import { useEffect, useRef } from "react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { Checkbox } from "@/components/ui/checkbox"
import { SftpFileActionDropdown } from "./sftp-file-action-dropdown"
import { useWorkspaceSftpTranslator } from "@/components/ssh-workspace/use-workspace-translator"
import { SftpFileContextMenu } from "@/components/sftp/sftp-context-menu"
import type { FileAction } from "@/components/sftp/file-action-menu"
import { renderSftpFileListIcon } from "@/components/sftp/sftp-file-icons"
import type { SftpFileItem } from "@/lib/sftp-file-utils"

export type SftpFileGridItemFile = Pick<SftpFileItem, "name" | "type" | "size" | "modified" | "permissions">

export interface SftpFileGridItemProps {
  registerDragItem: RegisterSftpDragItem
  file: SftpFileGridItemFile
  multi: boolean
  isSelected: boolean
  isEditing: boolean
  isDraggedOver: boolean
  isDragged: boolean
  editingFileName: string
  editInputRef: RefObject<HTMLInputElement | null>
  folderLabel: string
  onEditingFileNameChange: (value: string) => void
  onFinishRename: () => void
  onCancelRename: () => void
  onRenameBlur: (event: FocusEvent<HTMLInputElement>) => void
  onToggle: () => void
  onAction: (action: FileAction) => void
  onSelect: (fileName: string, event: MouseEvent<HTMLDivElement>) => void
  onDoubleClick: (fileName: string, fileType: "file" | "directory") => void
  onOpenContextMenu: (fileName: string, fileType: "file" | "directory") => void
  onCloseContextMenu: () => void
  selectedFilesCount: number
  onContextAction: (action: FileAction) => void
}

export function SftpFileGridItem({
  registerDragItem,
  file,
  multi,
  isSelected,
  isEditing,
  isDraggedOver,
  isDragged,
  editingFileName,
  editInputRef,
  folderLabel,
  onEditingFileNameChange,
  onFinishRename,
  onCancelRename,
  onRenameBlur,
  onSelect,
  onToggle,
  onAction,
  onDoubleClick,
  onOpenContextMenu,
  onCloseContextMenu,
  selectedFilesCount,
  onContextAction,
}: SftpFileGridItemProps) {
  const t = useWorkspaceSftpTranslator()
  const dragRef = useRef<HTMLDivElement | null>(null)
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

  const gridItem = (
    <div
      onMouseDown={(event) => {
        if (isEditing) {
          event.stopPropagation()
          return
        }
        onSelect(file.name, event)
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={() => {
        if (!isEditing) {
          onDoubleClick(file.name, file.type)
        }
      }}
      ref={dragRef}
      data-sftp-file-item={file.type}
      data-selected={isSelected || (isDraggedOver && file.type === "directory") ? "true" : undefined}
      className={cn(
        "group relative rounded-lg p-3 cursor-pointer select-none transition-colors duration-150 motion-reduce:transition-none hover:bg-table-row-hover",
        (isSelected || (isDraggedOver && file.type === "directory")) && "bg-table-row-selected hover:bg-table-row-selected",
        isDraggedOver && "ring-2 ring-inset ring-primary",
        isDragged && "opacity-50",
      )}
      title={file.name}
    >
      {!isEditing && <div className="absolute inset-x-1 top-0.5 flex items-center justify-between"
        onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
        {multi && <Checkbox className="ml-1 pointer-coarse:size-5" aria-label={t("toggleFile", { name: file.name })}
          checked={isSelected} onCheckedChange={onToggle} />}
        <div className="ml-auto"><SftpFileActionDropdown file={file} onAction={onAction} /></div>
      </div>}
      <div className="flex flex-col items-center gap-2 pt-3">
        <div className="flex h-11 items-center justify-center [&_svg]:size-9 [&_svg]:stroke-[1.4]">
          {renderSftpFileListIcon(file)}
        </div>
        <div className="min-w-0 w-full text-center">
          {isEditing ? (
            <Input
              ref={editInputRef}
              aria-label={t("actionRename")}
              value={editingFileName}
              onChange={(event) => onEditingFileNameChange(event.target.value)}
              onKeyDown={handleRenameKeyDown}
              onBlur={onRenameBlur}
              className={cn(
                "h-6 text-xs text-center px-1 bg-background text-foreground",
              )}
            />
          ) : (
            <button type="button" className="block w-full truncate rounded text-center text-xs font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              onClick={event => { if (event.detail === 0 || window.matchMedia("(pointer: coarse)").matches) onDoubleClick(file.name, file.type) }}
              onDoubleClick={event => { if (window.matchMedia("(pointer: coarse)").matches) event.stopPropagation() }}>
              {file.name}
            </button>
          )}
          <div className="truncate text-xs tabular-nums text-muted-foreground">
            {file.type === "directory" ? folderLabel : file.size}
          </div>
        </div>
      </div>
    </div>
  )

  if (isEditing) {
    return gridItem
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
      {gridItem}
    </SftpFileContextMenu>
  )
}
