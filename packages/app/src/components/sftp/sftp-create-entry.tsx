
import type { FocusEvent, KeyboardEvent, Ref, RefObject } from "react"
import { FileText, FolderOpen } from "lucide-react"
import { TableCell, TableRow } from "@/components/ui/table"
import { Input } from "@/components/ui/input"
import { useWorkspaceSftpTranslator } from "@/components/ssh-workspace/use-workspace-translator"
import { cn } from "@/lib/utils"

export interface SftpCreateEntryProps {
  containerRef?: Ref<HTMLDivElement>
  gridColumns?: number
  variant: "grid" | "list"
  type: "file" | "folder"
  name: string
  inputRef: RefObject<HTMLInputElement | null>
  onNameChange: (value: string) => void
  onConfirm: () => void
  onCancel: () => void
  onBlur: (event: FocusEvent<HTMLInputElement>) => void
}

export function SftpCreateEntry({
  variant,
  containerRef,
  gridColumns = 1,
  type,
  name,
  inputRef,
  onNameChange,
  onConfirm,
  onCancel,
  onBlur,
}: SftpCreateEntryProps) {
  const tSftp = useWorkspaceSftpTranslator()

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
    }
    if (event.key === "Enter") {
      onConfirm()
    } else if (event.key === "Escape") {
      onCancel()
    }

    if (variant === "list") {
      event.stopPropagation()
    }
  }

  if (variant === "grid") {
    return (
      <div ref={containerRef} className="grid gap-3 pb-3" style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }}>
        <div
          data-sftp-create-entry="grid"
          className={cn(
            "group relative rounded-lg p-3 cursor-pointer select-none bg-table-row-selected",
          )}
        >
          <div className="flex flex-col items-center gap-2">
            <div className="flex h-11 items-center justify-center text-muted-foreground">
              {type === "folder" ? <FolderOpen className="size-9" /> : <FileText className="size-9" />}
            </div>
            <div className="text-center w-full">
              <Input
                ref={inputRef} aria-label={tSftp(type === "folder" ? "contextNewFolder" : "contextNewFile")}
                value={name}
                onChange={(event) => onNameChange(event.target.value)}
                onKeyDown={handleKeyDown}
                onBlur={onBlur}
                className={cn(
                  "h-6 text-xs text-center px-1 bg-background text-foreground",
                )}
              />
              <div className="text-xs text-muted-foreground truncate mt-1">
                {type === "folder" ? tSftp("itemTypeFolder") : "0 B"}
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <TableRow
      data-sftp-create-entry="list"
      className={cn(
        "cursor-pointer transition-colors bg-table-row-selected border-b-0",
      )}
    >
      <TableCell>
        <div className="flex items-center gap-2">
          {type === "folder" ? (
            <FolderOpen className="h-4 w-4 text-muted-foreground" />
          ) : (
            <FileText className="h-4 w-4 text-muted-foreground" />
          )}
          <Input
            ref={inputRef} aria-label={tSftp(type === "folder" ? "contextNewFolder" : "contextNewFile")}
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={onBlur}
            onClick={(event) => event.stopPropagation()}
            className={cn(
              "h-7 text-sm px-2 flex-1 bg-background text-foreground",
            )}
          />
        </div>
      </TableCell>

      <TableCell className="text-right">
        <span className="font-mono text-xs text-muted-foreground">
          {type === "folder" ? "-" : "0 B"}
        </span>
      </TableCell>

      <TableCell>
        <span className="text-xs text-muted-foreground">
          {tSftp("justNow")}
        </span>
      </TableCell>

      <TableCell>
        <span className="font-mono text-xs text-muted-foreground">-</span>
      </TableCell>

      <TableCell className="text-right">
        <div className="h-7 w-7" />
      </TableCell>
    </TableRow>
  )
}
