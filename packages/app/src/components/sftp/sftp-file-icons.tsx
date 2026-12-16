
import type { ReactNode } from "react"
import { Database, FileArchive, FileAudio, FileCode, FileImage, FileText, FileVideo, FolderOpen } from "lucide-react"

export interface SftpFileIconItem {
  name: string
  type: "file" | "directory"
}

export interface SftpFileTypeInfo {
  color: string
  label: string
  icon: ReactNode
}

const FILE_TYPE_GROUPS = [
  { extensions: ["js", "jsx", "ts", "tsx", "py", "java", "c", "cpp", "go", "rs", "sh", "bash"], icon: FileCode },
  { extensions: ["jpg", "jpeg", "png", "gif", "bmp", "svg", "webp", "ico"], icon: FileImage },
  { extensions: ["mp4", "avi", "mov", "wmv", "flv", "mkv", "webm"], icon: FileVideo },
  { extensions: ["mp3", "wav", "flac", "aac", "ogg", "m4a"], icon: FileAudio },
  { extensions: ["zip", "tar", "gz", "rar", "7z", "bz2", "xz"], icon: FileArchive },
  { extensions: ["sql", "db", "sqlite", "mdb"], icon: Database },
  { extensions: ["txt", "md", "json", "xml", "yaml", "yml", "csv", "log"], icon: FileText },
]

function getExtension(fileName: string) {
  return fileName.split(".").pop()?.toLowerCase() || ""
}

function getFileTypeGroup(fileName: string) {
  const extension = getExtension(fileName)
  return FILE_TYPE_GROUPS.find((group) => group.extensions.includes(extension))
}

export function getSftpFileTypeInfo(fileName: string): SftpFileTypeInfo {
  const extension = getExtension(fileName)
  const group = getFileTypeGroup(fileName)
  const Icon = group?.icon ?? FileText

  return {
    color: "var(--muted-foreground)",
    label: extension.slice(0, 8).toUpperCase() || "FILE",
    icon: <Icon className="h-4 w-4" />,
  }
}

export function renderSftpFileListIcon(file: SftpFileIconItem) {
  if (file.type === "directory") {
    return <FolderOpen aria-hidden className="size-4 shrink-0 text-foreground/80" />
  }

  const Icon = getFileTypeGroup(file.name)?.icon ?? FileText
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
}
