/**
 * 容器日志查看对话框
 */

import { useEffect, useState, useCallback, useRef } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { RefreshCw, Loader2 } from 'lucide-react'
import type { DockerApiClient } from '@/lib/api/docker'
import { useTranslation } from "react-i18next"
import { FileEditor } from '@/components/sftp/file-editor'
import { PageLoading } from '@/components/page-loading'

interface ContainerLogsProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  serverId: string
  containerId: string
  containerName: string
  dockerClient: DockerApiClient
}

export function ContainerLogs({
  open,
  onOpenChange,
  serverId,
  containerId,
  containerName,
  dockerClient,
}: ContainerLogsProps) {
  const { t } = useTranslation('terminal')
  const request = useRef(0)
  const [failed, setFailed] = useState(false)
  const [logs, setLogs] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [tailLines, setTailLines] = useState(200)
  const [encoding, setEncoding] = useState("utf-8")

  // 加载日志
  const fetchLogs = useCallback(async () => {
    if (!containerId || !open) return
    const current = ++request.current
    setLoading(true)
    setFailed(false)
    try {
      const res = await dockerClient.getContainerLogs(serverId, containerId, tailLines, encoding)
      if (current === request.current) setLogs(res.data)
    } catch {
      if (current === request.current) setFailed(true)
    } finally {
      if (current === request.current) setLoading(false)
    }
  }, [open, containerId, dockerClient, encoding, serverId, tailLines])

  // 下载日志
  const downloadLogs = () => {
    const blob = new Blob([logs], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${containerName}-logs.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  // 打开时加载
  useEffect(() => {
    const requestRef = request
    void fetchLogs()
    return () => { requestRef.current++ }
  }, [fetchLogs])

  const displayContent = logs || (loading || failed ? '' : t('dockerNoLogs'))
  const fileName = `${containerName}-logs.log`

  return (
    <Dialog modal={false} open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[80dvh] max-h-[720px] max-w-[calc(100%-2rem)] flex-col overflow-hidden p-0 sm:max-w-[1100px]"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{t('dockerLogsTitle', { name: containerName })}</DialogTitle>
          <DialogDescription>{t('dockerLogsEditorDescription')}</DialogDescription>
        </DialogHeader>

        {failed && <p role="alert" className="border-b px-3 py-2 text-sm text-negative">{t(logs ? "dockerLogsStale" : "dockerLoadFailedHelp")}</p>}
        <FileEditor
          fileName={fileName}
          filePath={`/docker/containers/${containerId}/${fileName}`}
          fileContent={displayContent}
          isOpen={open}
          onClose={() => onOpenChange(false)}
          onSave={() => undefined}
          onDownload={logs && !loading && !failed ? downloadLogs : undefined}
          readOnly
          closeButtonLabel={t('dockerLogsClose')}
          scrollToBottomOnContentChange
          encoding={encoding}
          onEncodingChange={setEncoding}
          toolbarActions={
            <>
              <Select value={String(tailLines)} onValueChange={(value) => setTailLines(Number(value))}>
                <SelectTrigger
                  aria-label={t('dockerLogsTailLines')}
                  className="h-7 w-[104px] rounded border-border bg-background px-2 text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  {[100, 200, 500, 1000].map(lines => (
                    <SelectItem key={lines} value={String(lines)}>{t("dockerTailCount", { lines })}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={fetchLogs}
                disabled={loading}
                title={t('dockerLogsRefresh')}
                aria-label={t('dockerLogsRefresh')}
              >
                {loading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
              </Button>
            </>
          }
        />
        {loading && !logs && <PageLoading className="pointer-events-none absolute inset-0 z-10 min-h-0 bg-background/60" />}
      </DialogContent>
    </Dialog>
  )
}
