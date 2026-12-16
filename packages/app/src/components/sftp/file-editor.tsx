
import { Suspense, useState, useEffect, useDeferredValue, useMemo, useRef, type ComponentProps, type ReactNode } from "react"
import { FullscreenSurface } from "./fullscreen-surface"
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { getErrorMessage } from "@/lib/error-utils"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useWorkspaceSftpTranslator } from "@/components/ssh-workspace/use-workspace-translator"
import {
  Save,
  RotateCcw,
  Download,
  ArrowLeft,
  Maximize2,
  Minimize2,
  Search,
  Replace,
  FileCode,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { PreloadedMonacoEditor as MonacoEditor } from "@/lib/file-editor-preload"

type TextEncodingOption = {
  value: string
  label: string
}

const DEFAULT_TEXT_ENCODING_OPTIONS: TextEncodingOption[] = [
  { value: "utf-8", label: "UTF-8" },
  { value: "gbk", label: "GBK" },
  { value: "gb18030", label: "GB18030" },
  { value: "big5", label: "Big5" },
  { value: "shift_jis", label: "Shift-JIS" },
  { value: "euc-jp", label: "EUC-JP" },
  { value: "euc-kr", label: "EUC-KR" },
]

interface FileEditorProps {
  fileName: string
  filePath: string
  fileContent: string
  isOpen: boolean
  keyboardShortcutsEnabled?: boolean
  onReady?: () => void
  onClose: () => void
  onDraftChange?: (content: string) => void
  onSave: (content: string) => void | Promise<void>
  onDownload?: () => void
  readOnly?: boolean
  isBusy?: boolean
  toolbarActions?: ReactNode
  closeButtonLabel?: string
  scrollToBottomOnContentChange?: boolean
  encoding?: string
  encodingOptions?: TextEncodingOption[]
  onEncodingChange?: (encoding: string) => void
}

const getLanguage = (fileName: string): string => {
  const ext = fileName.split('.').pop()?.toLowerCase() || ''

  const languageMap: Record<string, string> = {
    js: 'javascript',
    jsx: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    json: 'json',
    html: 'html',
    css: 'css',
    scss: 'scss',
    less: 'less',
    py: 'python',
    java: 'java',
    c: 'c',
    cpp: 'cpp',
    cs: 'csharp',
    go: 'go',
    rs: 'rust',
    php: 'php',
    rb: 'ruby',
    sh: 'shell',
    bash: 'shell',
    sql: 'sql',
    xml: 'xml',
    yaml: 'yaml',
    yml: 'yaml',
    md: 'markdown',
    txt: 'plaintext',
    log: 'plaintext',
  }

  return languageMap[ext] || 'plaintext'
}

type Editor = Parameters<NonNullable<ComponentProps<typeof MonacoEditor>["onMount"]>>[0]

export function FileEditor({
  fileName,
  filePath,
  fileContent,
  isOpen,
  keyboardShortcutsEnabled = true,
  onClose,
  onReady,
  onSave,
  onDraftChange,
  onDownload,
  readOnly = false,
  isBusy = false,
  toolbarActions,
  closeButtonLabel,
  scrollToBottomOnContentChange = false,
  encoding,
  encodingOptions = DEFAULT_TEXT_ENCODING_OPTIONS,
  onEncodingChange,
}: FileEditorProps) {
  const t = useWorkspaceSftpTranslator()
  const { resolvedTheme } = useTheme()
  const [content, setContent] = useState(fileContent)
  const [saving, setSaving] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [error, setError] = useState("")
  const [ready, setReady] = useState(false)
  const [internalEncoding, setInternalEncoding] = useState(encoding ?? "utf-8")
  const editorRef = useRef<Editor | null>(null)
  const selectedEncoding = encoding ?? internalEncoding
  const modified = !readOnly && content !== fileContent
  const busy = saving || isBusy
  const language = getLanguage(fileName)
  const deferredContent = useDeferredValue(content)
  const stats = useMemo(() => {
    let lines = deferredContent.length ? 1 : 0
    for (let index = 0; index < deferredContent.length; index++) {
      if (deferredContent.charCodeAt(index) === 10) lines++
    }
    return { lines, chars: deferredContent.length, ending: deferredContent.includes("\r\n") ? "CRLF" : "LF" }
  }, [deferredContent])

  useEffect(() => {
    setContent(fileContent)
    setError("")
    if (!ready || !isOpen) return
    const editor = editorRef.current
    if (!editor) return
    const top = editor.getScrollTop()
    const followsTail = scrollToBottomOnContentChange &&
      editor.getScrollHeight() - editor.getLayoutInfo().height - top <= 24
    // Saving a file should not replace the model or clear its undo history.
    if (editor.getValue() !== fileContent) editor.setValue(fileContent)
    if (!scrollToBottomOnContentChange) return
    const frame = requestAnimationFrame(() => {
      if (editorRef.current !== editor || !editor.getModel()) return
      editor.setScrollTop(followsTail ? editor.getScrollHeight() : top)
    })
    return () => cancelAnimationFrame(frame)
  }, [fileContent, filePath, isOpen, ready, scrollToBottomOnContentChange])

  async function save() {
    if (readOnly || busy || !modified || !editorRef.current) return
    setSaving(true)
    setError("")
    try {
      await onSave(editorRef.current.getValue())
    } catch (cause) {
      setError(getErrorMessage(cause, t("toastSaveFileFailed")))
    } finally {
      setSaving(false)
    }
  }

  function reset() {
    editorRef.current?.setValue(fileContent)
    setContent(fileContent)
    onDraftChange?.(fileContent)
    setResetOpen(false)
    setError("")
  }

  async function runAction(actionId: string) {
    const editor = editorRef.current
    const action = editor?.getAction(actionId)
    if (!editor || !action || !action.isSupported()) {
      setError(t(actionId === "editor.action.formatDocument" ? "editorFormatUnavailable" : "operationNotAllowed"))
      return
    }
    setError("")
    try {
      editor.focus()
      await action.run()
    } catch (cause) {
      setError(getErrorMessage(cause, t(actionId === "editor.action.formatDocument" ? "editorFormatFailed" : "operationNotAllowed")))
    }
  }

  const closeLabel = closeButtonLabel ?? t("editorTitleBackToList")
  const expanded = fullscreen && keyboardShortcutsEnabled
  const fullscreenLabel = t(expanded ? "editorFullscreenExitTooltip" : "editorFullscreenEnterTooltip")
  const loading = <div className="grid h-full w-full place-items-center"><Spinner aria-label={t("editorLoading")} /></div>
  if (!isOpen) return null
  return (
    <FullscreenSurface fullscreen={expanded}>
      <div data-file-editor className={cn("flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background", expanded && "fixed inset-0 z-50")}
        onKeyDownCapture={event => {
          if (!keyboardShortcutsEnabled || event.nativeEvent.isComposing || event.keyCode === 229 || event.defaultPrevented ||
            resetOpen || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
          // Monaco can stop propagation before the browser shortcut reaches the workspace.
          if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s") {
            event.preventDefault()
            event.stopPropagation()
            if (!event.repeat) void save()
          }
        }}
        onKeyDown={event => {
          if (!keyboardShortcutsEnabled || event.nativeEvent.isComposing || event.keyCode === 229 || event.defaultPrevented ||
            resetOpen || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
          if (event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            if (fullscreen) setFullscreen(false)
            else if (!busy) onClose()
          }
        }}>
        <div className="@container/editor flex shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1.5">
          <Button variant="ghost" size="icon-sm" disabled={busy} title={closeLabel} aria-label={closeLabel} onClick={onClose}><ArrowLeft /></Button>
          <div className="flex min-w-16 flex-1 items-center gap-2">
            <span className="truncate text-sm font-medium" title={filePath}>{fileName}</span>
            {modified && <span className="shrink-0 text-xs text-caution">{t("editorBadgeUnsaved")}</span>}
            {readOnly && <span className="shrink-0 text-xs text-muted-foreground">{t("editorReadOnly")}</span>}
          </div>
          <div className="order-last flex max-w-full min-w-0 flex-wrap items-center gap-1 @xl/editor:order-none">
            {toolbarActions}
            <Button variant="ghost" size="icon-sm" disabled={!ready} title={t("editorActionFindTooltip")} aria-label={t("editorActionFind")}
              onClick={() => void runAction("actions.find")}><Search /></Button>
            {!readOnly && <>
              <Button variant="ghost" size="icon-sm" disabled={!ready || busy} title={t("editorActionReplaceTooltip")} aria-label={t("editorActionReplace")}
                onClick={() => void runAction("editor.action.startFindReplaceAction")}><Replace /></Button>
              <Button variant="ghost" size="icon-sm" disabled={!ready || busy} title={t("editorActionFormatTooltip")} aria-label={t("editorActionFormat")}
                onClick={() => void runAction("editor.action.formatDocument")}><FileCode /></Button>
              <Button variant="ghost" size="icon-sm" disabled={!modified || busy} title={t("editorActionResetTooltip")} aria-label={t("editorActionReset")}
                onClick={() => setResetOpen(true)}><RotateCcw /></Button>
            </>}
            {onDownload && <Button variant="ghost" size="icon-sm" title={t("editorActionDownloadTooltip")} aria-label={t("editorActionDownload")}
              onClick={onDownload}><Download /></Button>}
          </div>
          {!readOnly && <Button size="sm" disabled={!modified || busy || !ready} onClick={() => void save()} title={t("editorActionSaveTooltip")}>
            <Save />{t(saving ? "editorActionSaveSaving" : "editorActionSave")}
          </Button>}
          <Button variant="ghost" size="icon-sm" title={fullscreenLabel} aria-label={fullscreenLabel} onClick={() => setFullscreen(!fullscreen)}>
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </Button>
        </div>
        {error && <p role="alert" className="max-h-24 shrink-0 overflow-auto border-b px-3 py-2 text-sm text-negative [overflow-wrap:anywhere]">{error}</p>}
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
          <Suspense fallback={loading}>
            <MonacoEditor height="100%" width="100%" language={language} defaultValue={content}
              theme={resolvedTheme === "dark" ? "vs-dark" : "light"}
              onChange={value => {
                if (readOnly || value === undefined) return
                setContent(value)
                onDraftChange?.(value)
              }}
              options={{
                ariaLabel: fileName,
                fontSize: 13, fontFamily: "var(--font-jetbrains-mono), 'JetBrains Mono', Consolas, monospace",
                fontLigatures: true, lineNumbers: "on", minimap: { enabled: false }, scrollBeyondLastLine: false,
                automaticLayout: true, tabSize: 2, wordWrap: "on", readOnly: readOnly || busy,
                editContext: false, acceptSuggestionOnEnter: "smart", formatOnPaste: false, formatOnType: false,
                renderWhitespace: "selection", bracketPairColorization: { enabled: true }, smoothScrolling: false,
                cursorSmoothCaretAnimation: "off", padding: { top: 12, bottom: 12 },
                find: { addExtraSpaceOnTop: true, autoFindInSelection: "never", seedSearchStringFromSelection: "selection" },
              }}
              onMount={editor => {
                editorRef.current = editor
                if (scrollToBottomOnContentChange) editor.setScrollTop(editor.getScrollHeight())
                editor.onDidDispose(() => { if (editorRef.current === editor) editorRef.current = null })
                setReady(true)
                onReady?.()
              }}
              loading={loading} />
          </Suspense>
        </div>
        <div className="flex min-h-8 shrink-0 items-center gap-3 overflow-x-auto border-t px-3 py-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums scrollbar-custom">
          <span className="font-mono">{language.toUpperCase()}</span>
          {onEncodingChange ? <Select value={selectedEncoding} onValueChange={value => { setInternalEncoding(value); onEncodingChange(value) }}>
            <SelectTrigger aria-label={t("editorEncodingLabel")} className="h-6 border-0 bg-transparent px-1 font-mono text-xs shadow-none"><SelectValue /></SelectTrigger>
            <SelectContent align="start">{encodingOptions.map(option =>
              <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
          </Select> : <span>{encodingOptions.find(item => item.value === selectedEncoding)?.label ?? selectedEncoding.toUpperCase()}</span>}
          <span>{stats.ending}</span>
          <span className="ml-auto">{t("editorStatusLine", { line: stats.lines })}</span>
          <span>{t("editorStatusChars", { count: stats.chars })}</span>
        </div>
      </div>
      <AlertDialog open={resetOpen} onOpenChange={setResetOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("resetDraft")}</AlertDialogTitle>
            <AlertDialogDescription>{t("resetDraftHint")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("unsavedCancel")}</AlertDialogCancel>
            <Button variant="destructive" disabled={busy} onClick={reset}>{t("editorActionReset")}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </FullscreenSurface>
  )
}
