
import { FolderOpen, Upload } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { useWorkspaceSftpTranslator } from "@/components/ssh-workspace/use-workspace-translator"
import { cn } from "@/lib/utils"

export interface SftpFileBrowserStateProps {
  isDragging: boolean
  isLoading: boolean
  showLoadingOverlay: boolean
  isEmpty: boolean
  searchTerm: string
}

export function SftpFileBrowserState({
  isDragging,
  isLoading,
  showLoadingOverlay,
  isEmpty,
  searchTerm,
}: SftpFileBrowserStateProps) {
  const tSftp = useWorkspaceSftpTranslator()

  const dragOverlay = isDragging ? (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-primary/10 backdrop-blur-[2px] border-2 border-dashed border-primary/60 m-1 rounded-lg pointer-events-none animate-in fade-in-0 duration-200">
      <div className="text-center">
        <Upload className="mx-auto mb-3 size-6 text-primary motion-safe:animate-bounce" />
        <p className="text-base font-semibold text-primary">
          {tSftp("overlayDropTitle")}
        </p>
        <p className="text-xs text-primary/70 mt-1">
          {tSftp("overlayDropDescription")}
        </p>
      </div>
    </div>
  ) : null

  if (isLoading) {
    return (
      <>
        {dragOverlay}
        {showLoadingOverlay && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/40 backdrop-blur-[1px]">
            <Spinner className="size-8 text-muted-foreground" aria-label={tSftp("loadingFiles")} />
          </div>
        )}
      </>
    )
  }

  if (isEmpty) {
    return (
      <>
        {dragOverlay}
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <div className="text-center">
            <FolderOpen className={cn(
              "mx-auto mb-3 size-6 text-muted-foreground",
            )} />
            <h3 className={cn(
              "mb-1 text-sm font-medium text-foreground",
            )}>
              {searchTerm ? tSftp("emptyDirNoMatch") : tSftp("emptyDirTitle")}
            </h3>
            {!searchTerm && <p className="text-xs text-muted-foreground">{tSftp("emptyDirNoFiles")}</p>}
          </div>
        </div>
      </>
    )
  }

  return dragOverlay
}
