/**
 * 容器镜像更新弹窗组件
 * 支持两种更新模式：
 * 1. 仅更新镜像 (docker pull)
 * 2. 更新并重启 (Compose: docker compose pull && up -d, 非Compose: 仅pull并提示)
 */

import {
  Dialog,
  DialogContent,
} from '@/components/ui/dialog'
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHeader,
} from '@/components/ui/form-dialog'
import { Button } from '@/components/ui/button'
import { Download, RefreshCw, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { useTranslation } from "react-i18next"
import type { ComposeInfo } from '../types'

// 更新模式
export type UpdateMode = 'pull' | 'pull-restart'

// 更新信息
export interface UpdateInfo {
  imageName: string
  containerName: string
  updateCommand: string
  mode: UpdateMode
  composeInfo?: ComposeInfo
}

interface UpdateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  updateInfo: UpdateInfo | null
  onConfirmUpdate: (command: string) => void
}

export function UpdateDialog({
  open,
  onOpenChange,
  updateInfo,
  onConfirmUpdate,
}: UpdateDialogProps) {
  const { t } = useTranslation('terminal')

  const handleConfirm = () => {
    if (updateInfo?.updateCommand) {
      onConfirmUpdate(updateInfo.updateCommand)
      onOpenChange(false)
    }
  }

  const isPullOnly = updateInfo?.mode === 'pull'
  const isCompose = updateInfo?.composeInfo?.isCompose ?? false

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dismissOnEscape className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(32rem,calc(100dvh-2rem))] sm:max-w-xl`}>
        <FormDialogHeader
          title={isPullOnly ? t('dockerUpdateTitle') : t('dockerUpdateRestartTitle')}
          showDescription
          description={updateInfo?.containerName && (
            isPullOnly
              ? t('dockerUpdateDesc', { name: updateInfo.containerName })
              : t('dockerUpdateRestartDesc', { name: updateInfo.containerName })
          )}
        />

        <FormDialogBody>
          <div className="space-y-4">
            {/* 模式提示 */}
            <div className={isPullOnly ? "flex items-center" : "flex items-center text-caution"}>
              {isPullOnly ? (
                <Download className="h-5 w-5 mr-2 flex-shrink-0" />
              ) : (
                <RefreshCw className="h-5 w-5 mr-2 flex-shrink-0" />
              )}
              <span className="text-sm font-medium">
                {isPullOnly ? t('dockerUpdateHint') : t('dockerUpdateRestartHint')}
              </span>
            </div>

            {/* Compose 检测结果 */}
            {!isPullOnly && (
              <div className="flex items-start gap-2 break-all border-y py-3">
                {isCompose ? (
                  <CheckCircle2 className="h-5 w-5 text-muted-foreground flex-shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="h-5 w-5 text-caution flex-shrink-0 mt-0.5" />
                )}
                <div className="text-sm">
                  {isCompose ? (
                    <>
                      <p className="font-medium text-muted-foreground">
                        {t('dockerComposeDetected')}
                      </p>
                      <p className="text-muted-foreground mt-1">
                        {t('dockerComposeInfo', {
                          project: updateInfo?.composeInfo?.project ?? "",
                          service: updateInfo?.composeInfo?.service ?? "",
                        })}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-medium text-caution">
                        {t('dockerNotComposeWarning')}
                      </p>
                      <p className="text-caution mt-1">
                        {t('dockerNotComposeHint')}
                      </p>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* 镜像信息 */}
            <div className="text-sm space-y-1.5">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="text-muted-foreground">{t('dockerImageName')}:</span>
                <span className="min-w-0 select-text break-all font-mono text-xs">{updateInfo?.imageName}</span>
              </div>
              {!isPullOnly && isCompose && updateInfo?.composeInfo?.workDir && (
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-muted-foreground">{t('dockerComposeWorkDir')}:</span>
                  <span className="min-w-0 select-text break-all font-mono text-xs" title={updateInfo.composeInfo.workDir}>
                    {updateInfo.composeInfo.workDir}
                  </span>
                </div>
              )}
            </div>

            {/* 命令预览 */}
            <div>
              <p className="text-sm text-muted-foreground mb-2">{t('dockerUpdateCommandPreview')}:</p>
              <div className="rounded-md border bg-muted/50 p-3">
                <pre tabIndex={0} className="max-h-52 select-text overflow-auto whitespace-pre-wrap break-all font-mono text-xs leading-5">
                  {updateInfo?.updateCommand}
                </pre>
              </div>
            </div>
          </div>
        </FormDialogBody>

        <FormDialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('dockerUpdateCancel')}
          </Button>
          <Button onClick={handleConfirm}>
            {isPullOnly ? t('dockerUpdateConfirm') : t('dockerUpdateRestartConfirm')}
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
