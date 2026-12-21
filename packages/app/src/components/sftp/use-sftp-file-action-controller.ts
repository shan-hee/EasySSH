import { useWorkspaceAction } from "@/components/ssh-workspace/use-workspace-action"

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type Dispatch,
  type FocusEvent,
  type RefObject,
  type SetStateAction,
} from "react"
import type { FileAction } from "@/components/sftp/file-action-menu"
import {
  formatSftpDeleteOperationError,
  formatSftpOperationError,
  type BatchDeleteResult,
} from "@/lib/session/sftp-operations"
import type { SshWorkspaceNotifier } from "@/lib/session/workspace"
import { joinSftpRemotePath, resolveSftpNavigationPath, sftpRemoteBaseName, type SftpFileItem } from "@/lib/sftp-file-utils"
import { loadFileEditor } from "@/lib/file-editor-preload"

type SftpTranslator = (key: string, params?: Record<string, string | number>) => string

export type SftpFileActionItem = Pick<SftpFileItem, "name" | "type" | "size" | "modified" | "permissions">
export type SftpCreateEntryType = "file" | "folder"

export interface SftpEditorState {
  isOpen: boolean
  fileName: string
  filePath: string
  content: string
}

export interface SftpChmodDialogState {
  isOpen: boolean
  fileName: string
  filePath: string
  permissions: string
}

export interface SftpDeleteConfirmDialogState {
  isOpen: boolean
  serverId: string
  path: string
  batch: boolean
  targets: Pick<SftpFileActionItem, "name" | "type">[]
}

export interface SftpFileContextMenuState {
  fileName?: string
  fileType?: "file" | "directory"
  isBlank?: boolean
  key?: number
}

export interface UseSftpFileActionControllerOptions {
  keyboardShortcutsEnabled: boolean
  serverId: string
  currentPath: string
  files: Pick<SftpFileItem, "name">[]
  directoryBusy: boolean
  filteredFiles: SftpFileActionItem[]
  selectedFiles: string[]
  setSelectedFiles: Dispatch<SetStateAction<string[]>>
  clearSelectedFiles: () => void
  onSelectAll: () => void
  editInputRef: RefObject<HTMLInputElement | null>
  fileInputRef: RefObject<HTMLInputElement | null>
  excludePatterns: string[]
  tSftp: SftpTranslator
  notifier?: SshWorkspaceNotifier
  chmodFile?: (serverId: string, path: string, mode: string) => Promise<unknown>
  editingSessionLabelRef?: { current: boolean }
  onNavigate: (path: string) => void
  onNavigateBack?: () => void | Promise<void>
  canNavigateBack?: boolean
  onInternalBackHandlerChange?: (
    handler: { handle: () => boolean | Promise<boolean> } | null
  ) => void
  onDownload: (fileName: string) => void
  onDelete: (fileName: string, isDirectory: boolean) => void | Promise<void>
  onBatchDelete?: (fileNames: string[], hasDirectory: boolean) => Promise<BatchDeleteResult>
  onBatchDownload?: (fileNames: string[], excludePatterns?: string[]) => Promise<void>
  onCreateFolder: (name: string) => void | Promise<void>
  onCreateFile?: (name: string) => void | Promise<void>
  onRename: (oldName: string, newName: string) => void | Promise<void>
  onRefresh: () => void
  onReadFile?: (fileName: string) => Promise<string>
  onSaveFile?: (fileName: string, content: string) => Promise<void>
  onUploadFiles: (files: FileList) => void | Promise<void>
}

const emptyEditorState: SftpEditorState = {
  isOpen: false,
  fileName: "",
  filePath: "",
  content: "",
}

const emptyChmodDialogState: SftpChmodDialogState = {
  isOpen: false,
  fileName: "",
  filePath: "",
  permissions: "",
}

const emptyDeleteConfirmDialogState: SftpDeleteConfirmDialogState = {
  isOpen: false,
  serverId: "", path: "", batch: false, targets: [],
}

const defaultNotifier: SshWorkspaceNotifier = {
  success: () => undefined,
  error: () => undefined,
  promise: <T,>(promise: Promise<T>, messages: {
    loading: string
    success: string | ((data: T) => string)
    error: string | ((error: unknown) => string)
  }) => {
    void messages
    void promise.catch(() => undefined)
    return promise
  },
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  return (
    target.matches("input, textarea, select, [role='textbox']") ||
    target.isContentEditable ||
    target.closest("[role='menu'], [role='listbox'], .xterm, .monaco-editor, [inert], [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='tree'], [role='dialog'], [role='alertdialog']") !== null
  )
}

export function useSftpFileActionController({
  keyboardShortcutsEnabled,
  serverId,
  currentPath,
  files,
  directoryBusy,
  filteredFiles,
  selectedFiles,
  setSelectedFiles,
  clearSelectedFiles,
  onSelectAll,
  editInputRef,
  fileInputRef,
  excludePatterns,
  tSftp,
  notifier = defaultNotifier,
  chmodFile,
  editingSessionLabelRef,
  onNavigate: navigateDirectory,
  onNavigateBack,
  canNavigateBack,
  onInternalBackHandlerChange,
  onDownload,
  onDelete,
  onBatchDelete,
  onBatchDownload,
  onCreateFolder,
  onCreateFile,
  onRename,
  onRefresh,
  onReadFile,
  onSaveFile,
  onUploadFiles,
}: UseSftpFileActionControllerOptions) {
  const can = useWorkspaceAction()
  const blurTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const entryVersion = useRef(0)
  const [contextMenu, setContextMenu] = useState<SftpFileContextMenuState | null>(null)
  const [editingFile, setEditingFile] = useState<string | null>(null)
  const [editingFileName, setEditingFileName] = useState("")
  const [creatingNew, setCreatingNew] = useState<SftpCreateEntryType | null>(null)
  const [pendingFilePath, setPendingFilePath] = useState<string | null>(null)
  const fileRequestVersion = useRef(0)
  const [editorState, setEditorState] = useState<SftpEditorState>(emptyEditorState)
  const [chmodDialog, setChmodDialog] = useState<SftpChmodDialogState>(emptyChmodDialogState)
  const [deleting, setDeleting] = useState(false)
  const [deleteConfirmDialog, setDeleteConfirmDialog] = useState<SftpDeleteConfirmDialogState>(emptyDeleteConfirmDialogState)

  const draftRef = useRef("")
  const savingRef = useRef(false)
  const [isSavingEditor, setIsSavingEditor] = useState(false)
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null)
  const [leaveError, setLeaveError] = useState<string | null>(null)
  const handleDraftChange = useCallback((content: string) => { draftRef.current = content }, [])
  const requestLeave = useCallback((action: () => void) => {
    if (savingRef.current) return
    if (editorState.isOpen && draftRef.current !== editorState.content) {
      setLeaveError(null)
      setPendingLeave(() => action)
    } else action()
  }, [editorState.isOpen, editorState.content])

  const closeEditor = useCallback(() => {
    fileRequestVersion.current += 1
    setPendingFilePath(null)
    draftRef.current = ""
    setEditorState(emptyEditorState)
  }, [])
  const leaveEditor = useCallback((action: () => void) => requestLeave(() => {
    closeEditor()
    action()
  }), [requestLeave, closeEditor])
  const onNavigate = useCallback((path: string) => leaveEditor(() => navigateDirectory(path)), [leaveEditor, navigateDirectory])

  const openEditor = useCallback(async (fileName: string) => {
    if (!can("files.read")) return
    if (!onReadFile) {
      notifier.error(tSftp("toastServiceUnavailable"))
      return
    }

    const requestVersion = ++fileRequestVersion.current
    const fullPath = resolveSftpNavigationPath(fileName, currentPath)
    setPendingFilePath(fullPath)

    try {
      // 读取文件与加载编辑器并行；路径指示器持续到编辑器挂载完成。
      const [content] = await Promise.all([onReadFile(fullPath), loadFileEditor()])
      if (requestVersion !== fileRequestVersion.current) return
      draftRef.current = content
      setEditorState({
        isOpen: true,
        fileName: sftpRemoteBaseName(fullPath, fileName),
        filePath: fullPath,
        content,
      })
    } catch {
      if (requestVersion !== fileRequestVersion.current) return
      setPendingFilePath(null)
      notifier.error(tSftp("toastReadFileFailed"))
    }
  }, [can, currentPath, notifier, onReadFile, tSftp])

  const handleOpenEditor = useCallback((path: string) => {
    if (editorState.isOpen && resolveSftpNavigationPath(path, currentPath) === editorState.filePath) return
    requestLeave(() => { void openEditor(path) })
  }, [requestLeave, openEditor, currentPath, editorState.isOpen, editorState.filePath])

  useLayoutEffect(() => {
    setPendingFilePath(null)
    return () => { fileRequestVersion.current += 1 }
  }, [currentPath, serverId])

  useLayoutEffect(() => {
    closeEditor()
    setPendingLeave(null)
    setLeaveError(null)
  }, [serverId, closeEditor])

  const handleEditorReady = useCallback((filePath: string) => {
    setPendingFilePath((pending) => pending === filePath ? null : pending)
  }, [])

  const handleCloseEditor = useCallback(() => requestLeave(closeEditor), [requestLeave, closeEditor])

  const handleSaveFile = useCallback(async (content: string) => {
    if (!can("files.write")) throw new Error(tSftp("operationNotAllowed"))
    if (!onSaveFile) throw new Error(tSftp("toastServiceUnavailable"))
    if (savingRef.current) throw new Error(tSftp("editorActionSaveSaving"))
    const path = editorState.filePath
    savingRef.current = true
    setIsSavingEditor(true)
    try {
      await onSaveFile(path, content)
      setEditorState((previous) => previous.filePath === path ? { ...previous, content } : previous)
    } finally {
      savingRef.current = false
      setIsSavingEditor(false)
    }
  }, [can, editorState.filePath, onSaveFile, tSftp])

  const resolveLeave = useCallback(async (choice: "save" | "discard" | "cancel") => {
    if (savingRef.current) return
    if (choice === "cancel") { setPendingLeave(null); setLeaveError(null); return }
    try {
      if (choice === "save") await handleSaveFile(draftRef.current)
      setPendingLeave(null)
      setLeaveError(null)
      pendingLeave?.()
    } catch (error) {
      setLeaveError(formatSftpOperationError(error, tSftp, "toastSaveFileFailed", "toastSaveFileFailedWithMessage"))
    }
  }, [handleSaveFile, pendingLeave, tSftp])

  const handleFileDoubleClick = useCallback((fileName: string, fileType: "file" | "directory") => {
    if (fileType === "directory") {
      if (!can("files.list")) return
      fileRequestVersion.current += 1
      setPendingFilePath(null)
      const next = joinSftpRemotePath(currentPath, fileName)
      onNavigate(next)
      return
    }

    void handleOpenEditor(fileName)
  }, [can, currentPath, handleOpenEditor, onNavigate])

  const openFileContextMenu = useCallback((fileName: string, fileType: "file" | "directory") => {
    setContextMenu({
      fileName,
      fileType,
      isBlank: false,
      key: Date.now(),
    })

    if (!selectedFiles.includes(fileName)) {
      setSelectedFiles([fileName])
    }
  }, [selectedFiles, setSelectedFiles])

  const openBlankContextMenu = useCallback(() => {
    setContextMenu({
      isBlank: true,
      key: Date.now(),
    })
  }, [])

  const closeContextMenu = useCallback(() => {
    setContextMenu(null)
  }, [])

  const handleInputChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const inputFiles = event.target.files
    if (inputFiles) {
      void onUploadFiles(inputFiles)
    }
    event.target.value = ""
  }, [onUploadFiles])

  const clearBlur = useCallback(() => {
    if (blurTimeoutRef.current !== null) clearTimeout(blurTimeoutRef.current)
    blurTimeoutRef.current = null
  }, [])

  const cancelEntry = useCallback(() => {
    clearBlur()
    entryVersion.current += 1
    setEditingFile(null)
    setCreatingNew(null)
    setEditingFileName("")
  }, [clearBlur])

  useLayoutEffect(() => {
    cancelEntry()
    setContextMenu(null)
    setChmodDialog(emptyChmodDialogState)
    setDeleteConfirmDialog(emptyDeleteConfirmDialogState)
    return () => {
      entryVersion.current += 1
      clearBlur()
    }
  }, [currentPath, serverId, cancelEntry, clearBlur])

  // Never let a delayed blur apply a snapshot from before a refresh or permission change.
  useLayoutEffect(() => clearBlur, [can, files, directoryBusy, clearBlur])

  const startRename = useCallback((fileName: string) => {
    if (directoryBusy || !can("files.write")) return
    cancelEntry()
    setEditingFile(fileName)
    setEditingFileName(fileName)
  }, [can, cancelEntry, directoryBusy])

  const startCreateNew = useCallback((type: SftpCreateEntryType) => {
    if (directoryBusy || !can("files.write")) return
    cancelEntry()
    setCreatingNew(type)
    setEditingFileName(type === "folder" ? tSftp("defaultNewFolderName") : tSftp("defaultNewFileName"))
  }, [can, cancelEntry, directoryBusy, tSftp])

  const finishEntry = useCallback(async () => {
    clearBlur()
    const nextName = editingFileName.trim()
    if (!nextName || nextName === editingFile || (!editingFile && !creatingNew)) return cancelEntry()
    if (directoryBusy || !can("files.write")) {
      notifier.error(tSftp("operationNotAllowed"))
      return cancelEntry()
    }
    // Creation uses an empty write on some hosts. Check *all* entries, including
    // hidden names and items excluded by search, before calling that adapter.
    if (nextName === "." || nextName === ".." || nextName.includes("/") || nextName.includes("\\") || nextName.includes("\0")) {
      notifier.error(tSftp("invalidEntryName"))
      editInputRef.current?.select()
      return
    }
    if (editingFile && !files.some(file => file.name === editingFile)) {
      notifier.error(tSftp("selectionChanged"))
      return cancelEntry()
    }
    if (files.some(file => file.name === nextName)) {
      notifier.error(tSftp("entryAlreadyExists", { name: nextName }))
      editInputRef.current?.select()
      return
    }
    cancelEntry()
    const operation = entryVersion.current
    try {
      if (editingFile) await onRename(editingFile, nextName)
      else if (creatingNew === "folder") await onCreateFolder(nextName)
      else if (onCreateFile) await onCreateFile(nextName)
      else if (onSaveFile) await onSaveFile(nextName, "")
      else notifier.error(tSftp("toastServiceUnavailable"))
    } catch {
      // The operation notifier owns the failure message. Only restore this
      // draft if the user is still here and has not started another action.
      if (operation !== entryVersion.current) return
      setEditingFile(editingFile)
      setCreatingNew(creatingNew)
      setEditingFileName(nextName)
    }
  }, [can, cancelEntry, clearBlur, creatingNew, directoryBusy, editInputRef, editingFile, editingFileName, files,
    notifier, onCreateFile, onCreateFolder, onRename, onSaveFile, tSftp])

  const handleEntryBlur = useCallback((event: FocusEvent) => {
    clearBlur()
    const next = event.relatedTarget
    const openingMenu = next instanceof Element && next.closest("button, [role='menuitem'], [role='menu']")
    blurTimeoutRef.current = setTimeout(() => {
      if (editInputRef.current && editInputRef.current !== document.activeElement) void finishEntry()
    }, openingMenu ? 150 : 50)
  }, [clearBlur, editInputRef, finishEntry])

  const handleBatchDownload = useCallback(async (fileNames?: string[]) => {
    if (!can("files.download")) return
    const paths = fileNames && fileNames.length > 0
      ? fileNames
      : selectedFiles.length > 0
        ? selectedFiles
        : contextMenu?.fileName
          ? [contextMenu.fileName]
          : []

    if (paths.length === 0) return

    if (onBatchDownload) {
      try {
        await onBatchDownload(paths, excludePatterns)
        setSelectedFiles([])
      } catch (error: unknown) {
        console.error("[SftpManager] 批量下载失败:", error)
        notifier.error(formatSftpOperationError(
          error,
          tSftp,
          "toastBatchDownloadFailed",
          "toastBatchDownloadFailedWithMessage",
        ))
      }
    } else {
      paths.forEach((path) => onDownload(path))
      setSelectedFiles([])
    }
  }, [can, contextMenu, excludePatterns, notifier, onBatchDownload, onDownload, selectedFiles, setSelectedFiles, tSftp])

  const requestDeletion = useCallback((names: string[], batch: boolean) => {
    if (!can("files.delete") || !names.length) return
    const wanted = new Set(names)
    const targets = filteredFiles.filter(file => wanted.has(file.name) && file.name !== "." && file.name !== "..")
      .map(({ name, type }) => ({ name, type }))
    if (targets.length !== wanted.size) {
      notifier.error(tSftp("selectionChanged"))
      return
    }
    setDeleteConfirmDialog({ isOpen: true, serverId, path: currentPath, targets, batch })
  }, [can, currentPath, filteredFiles, notifier, serverId, tSftp])

  const requestDelete = useCallback((name: string) => requestDeletion([name], false), [requestDeletion])
  const requestBatchDelete = useCallback(() => requestDeletion(selectedFiles, true), [requestDeletion, selectedFiles])

  // Confirm the displayed snapshot, not a selection changed by navigation or a refresh.
  const confirmDelete = useCallback(async () => {
    const { targets, path, batch, isOpen, serverId: targetServer } = deleteConfirmDialog
    if (!isOpen || deleting || !targets.length) return
    const visible = new Map(filteredFiles.map(file => [file.name, file.type]))
    if (!can("files.delete") || path !== currentPath || targetServer !== serverId ||
      targets.some(file => visible.get(file.name) !== file.type)) {
      notifier.error(tSftp("selectionChanged"))
      setDeleteConfirmDialog(emptyDeleteConfirmDialogState)
      return
    }
    setDeleting(true)
    const version = entryVersion.current
    try {
      if (batch && onBatchDelete) {
        const result = await onBatchDelete(targets.map(file => file.name), targets.some(file => file.type === "directory"))
        if (version !== entryVersion.current) return
        const failed = result.failed.map(item => sftpRemoteBaseName(item.path, item.path)).filter(Boolean)
        if (result.failed.length) {
          notifier.error(tSftp("toastBatchDeletePartialFailed", {
            count: result.failed.length, names: failed.slice(0, 5).join(", ") || "-",
          }))
        }
        setSelectedFiles(selected => selected.filter(name => failed.includes(name)))
      } else {
        for (const file of targets) {
          if (version !== entryVersion.current) return
          await onDelete(file.name, file.type === "directory")
        }
        if (version !== entryVersion.current) return
        const removed = new Set(targets.map(file => file.name))
        setSelectedFiles(selected => selected.filter(name => !removed.has(name)))
      }
      setDeleteConfirmDialog(emptyDeleteConfirmDialogState)
    } catch (cause) {
      notifier.error(formatSftpDeleteOperationError(cause, tSftp, batch))
    } finally {
      setDeleting(false)
    }
  }, [can, currentPath, deleteConfirmDialog, deleting, filteredFiles, notifier, onBatchDelete, onDelete, serverId, setSelectedFiles, tSftp])

  const handleFileAction = useCallback((file: SftpFileActionItem, action: FileAction) => {
    switch (action) {
      case "open":
        if (file.type === "directory") {
          if (!can("files.list")) return
          onNavigate(joinSftpRemotePath(currentPath, file.name))
        } else {
          void handleOpenEditor(file.name)
        }
        break
      case "download":
        if (!can("files.download")) return
        setSelectedFiles([file.name])
        if (file.type === "directory") {
          void handleBatchDownload([file.name])
        } else {
          onDownload(file.name)
        }
        break
      case "rename":
        startRename(file.name)
        break
      case "chmod":
        if (!can("files.write")) return
        setChmodDialog({
          isOpen: true,
          fileName: file.name,
          filePath: joinSftpRemotePath(currentPath, file.name),
          permissions: file.permissions,
        })
        break
      case "delete":
        requestDelete(file.name)
        break
    }
  }, [can, currentPath, handleBatchDownload, handleOpenEditor, onDownload, onNavigate, requestDelete, setSelectedFiles, startRename])

  const contextMenuFile = useMemo<SftpFileActionItem | null>(() => {
    if (!contextMenu?.fileName || !contextMenu.fileType) {
      return null
    }

    const file = filteredFiles.find((item) => item.name === contextMenu.fileName)
    return {
      name: contextMenu.fileName,
      type: contextMenu.fileType,
      size: file?.size ?? "",
      modified: file?.modified ?? "",
      permissions: file?.permissions ?? "",
    }
  }, [contextMenu, filteredFiles])

  const handleContextMenuAction = useCallback((action: FileAction) => {
    if (!contextMenuFile) {
      return
    }

    if (action === "download" && selectedFiles.length > 1) {
      void handleBatchDownload()
      return
    }
    if (action === "delete" && selectedFiles.length > 1) {
      requestBatchDelete()
      return
    }

    handleFileAction(contextMenuFile, action)
  }, [contextMenuFile, handleBatchDownload, handleFileAction, requestBatchDelete, selectedFiles.length])

  const setChmodDialogOpen = useCallback((open: boolean) => {
    setChmodDialog((prev) => ({ ...prev, isOpen: open }))
  }, [])

  const setDeleteConfirmDialogOpen = useCallback((open: boolean) => {
    if (!open && !deleting) setDeleteConfirmDialog(emptyDeleteConfirmDialogState)
  }, [deleting])

  const handleChmod = useCallback(async (mode: string) => {
    if (!can("files.write")) throw new Error(tSftp("operationNotAllowed"))
    const fileName = chmodDialog.fileName
    const filePath = chmodDialog.filePath
    const chmodPromise = (chmodFile
      ? chmodFile(serverId, filePath, mode)
      : Promise.reject(new Error("SFTP chmod adapter is not configured")))
      .then(() => {
        onRefresh()
      })

    notifier.promise(chmodPromise, {
      loading: tSftp("toastChmodLoading", { file: fileName }),
      success: tSftp("toastChmodSuccess", { file: fileName }),
      error: (error) => formatSftpOperationError(
        error,
        tSftp,
        "toastChmodFailedGeneric",
        "toastChmodFailed",
      ),
    })

    return chmodPromise
  }, [can, chmodDialog.fileName, chmodDialog.filePath, chmodFile, notifier, onRefresh, serverId, tSftp])

  const handleInternalBack = useCallback(async () => {
    if (editorState.isOpen) {
      handleCloseEditor()
      return true
    }

    if (canNavigateBack && onNavigateBack) {
      await onNavigateBack()
      return true
    }

    return false
  }, [canNavigateBack, editorState.isOpen, handleCloseEditor, onNavigateBack])

  useEffect(() => {
    const hasInternalBack = editorState.isOpen || !!canNavigateBack
    onInternalBackHandlerChange?.(hasInternalBack ? { handle: handleInternalBack } : null)

    return () => {
      onInternalBackHandlerChange?.(null)
    }
  }, [canNavigateBack, editorState.isOpen, handleInternalBack, onInternalBackHandlerChange])

  useEffect(() => {
    if (!keyboardShortcutsEnabled) {
      return
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-terminal-layout]") && !event.target.closest('[data-terminal-tool="files"]')) return
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || isEditableKeyboardTarget(event.target) || deleteConfirmDialog.isOpen) {
        return
      }

      if (editorState.isOpen) {
        if (event.key === "Escape") {
          event.preventDefault()
          handleCloseEditor()
        }
        return
      }

      if (editingFile || creatingNew || editingSessionLabelRef?.current) return

      const isMac = navigator.platform.toUpperCase().includes("MAC")
      const cmdOrCtrl = isMac ? event.metaKey : event.ctrlKey

      if (cmdOrCtrl && event.key === "a") {
        event.preventDefault()
        onSelectAll()
      }

      if (!event.repeat && (event.key === "Delete" || event.key === "Backspace") && selectedFiles.length > 0) {
        event.preventDefault()
        requestBatchDelete()
      }

      if (event.key === "F2" && selectedFiles.length === 1) {
        event.preventDefault()
        startRename(selectedFiles[0])
      }

      if (cmdOrCtrl && event.key === "d" && selectedFiles.length > 0) {
        event.preventDefault()
        void handleBatchDownload()
      }

      if (cmdOrCtrl && event.key === "r") {
        event.preventDefault()
        onRefresh()
      }

      if (cmdOrCtrl && event.shiftKey && event.key === "N") {
        event.preventDefault()
        startCreateNew("folder")
      }

      if (cmdOrCtrl && !event.shiftKey && event.key === "n") {
        event.preventDefault()
        startCreateNew("file")
      }

      if (can("files.upload") && cmdOrCtrl && event.key === "u") {
        event.preventDefault()
        fileInputRef.current?.click()
      }

      if (event.key === "Escape" && selectedFiles.length > 0) {
        event.preventDefault()
        clearSelectedFiles()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [
    can,
    clearSelectedFiles,
    deleteConfirmDialog.isOpen,
    creatingNew,
    editingSessionLabelRef,
    editingFile,
    editorState.isOpen,
    fileInputRef,
    handleBatchDownload,
    handleCloseEditor,
    keyboardShortcutsEnabled,
    onSelectAll,
    onRefresh,
    requestBatchDelete,
    selectedFiles,
    setSelectedFiles,
    startCreateNew,
    startRename,
  ])

  useLayoutEffect(() => {
    if (!editingFile && !creatingNew) {
      return
    }

    let focusTimeout: ReturnType<typeof setTimeout> | null = null
    const frame = requestAnimationFrame(() => {
      focusTimeout = setTimeout(() => {
        editInputRef.current?.focus()
        editInputRef.current?.select()
      }, 100)
    })

    return () => {
      cancelAnimationFrame(frame)
      if (focusTimeout) {
        clearTimeout(focusTimeout)
      }
    }
  }, [creatingNew, editInputRef, editingFile])

  return {
    contextMenu,
    contextMenuFile,
    editingFile,
    editingFileName,
    creatingNew,
    editorState,
    pendingFilePath,
    handleEditorReady,
    handleOpenEditor,
    handleDraftChange,
    isSavingEditor,
    pendingLeave,
    leaveError,
    resolveLeave,
    leaveEditor,
    navigateWithGuard: onNavigate,
    chmodDialog,
    deleteConfirmDialog,
    deleting,
    setEditingFileName,
    setChmodDialogOpen,
    setDeleteConfirmDialogOpen,
    closeContextMenu,
    handleInputChange,
    handleFileDoubleClick,
    handleContextMenu: openFileContextMenu,
    handleBlankContextMenu: openBlankContextMenu,
    finishEntry,
    cancelEntry,
    handleEntryBlur,
    startCreateNew,
    handleCloseEditor,
    handleSaveFile,
    handleBatchDownload,
    requestBatchDelete,
    confirmDelete,
    handleFileAction,
    handleContextMenuAction,
    handleChmod,
  }
}
