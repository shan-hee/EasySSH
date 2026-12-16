import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Loader2, Settings2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { AIModelSelector, parseAIModels } from "@/components/ai-agent/ai-model-selector"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SettingsPanel, SettingsPanelToggle } from "@/components/assistant-ui/elements/settings-panel"
import { toast } from "@/components/ui/sonner"
import { PageLoading } from "@/components/page-loading"
import type {
  AIConfig,
  AIConfigInput,
  AIModelsProbeInput,
  AIModelsProbeResult,
} from "@/lib/api/ai-config"

export interface AIAssistantConfigAdapter {
  queryKey?: unknown[]
  getConfig: () => Promise<AIConfig>
  saveConfig: (config: AIConfigInput) => Promise<AIConfig>
  probeModels: (input: AIModelsProbeInput) => Promise<AIModelsProbeResult>
}

interface AIAssistantConfigPopoverProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger: ReactNode
  onSaved?: () => void
  adapter: AIAssistantConfigAdapter
  side?: "bottom" | "right"
}

interface AIConfigForm {
  enabled: boolean
  provider: string
  api_key: string
  endpoint: string
  models: string
}

const DEFAULT_FORM: AIConfigForm = {
  enabled: true,
  provider: "openai",
  api_key: "",
  endpoint: "",
  models: ""
}

function getErrorMessage(error: unknown, defaultMessage: string): string {
  if (error && typeof error === "object") {
    if ("detail" in error) {
      const detail = error.detail
      if (typeof detail === "string") {
        return detail
      }
      if (detail && typeof detail === "object") {
        if ("message" in detail && typeof detail.message === "string") {
          return detail.message
        }
        if ("error" in detail && typeof detail.error === "string") {
          return detail.error
        }
      }
    }
    if ("message" in error && typeof error.message === "string") {
      return error.message
    }
  }
  return defaultMessage
}

function toForm(config: AIConfig): AIConfigForm {
  return {
    enabled: config.enabled,
    provider: config.provider || "openai",
    api_key: "",
    endpoint: config.endpoint || "",
    models: config.models.join(",")
  }
}

export function AIAssistantConfigPopover({
  open,
  onOpenChange,
  trigger,
  onSaved,
  adapter,
  side = "bottom"
}: AIAssistantConfigPopoverProps) {
  const { t } = useTranslation("aiAssistant")
  const { t: tAccount } = useTranslation("accountSettings")
  const queryClient = useQueryClient()
  const { t: common } = useTranslation("common")
  const [loadError, setLoadError] = useState("")
  const loadVersion = useRef(0)
  const probeVersion = useRef(0)

  const [config, setConfig] = useState<AIConfig | null>(null)
  const [form, setForm] = useState<AIConfigForm>(DEFAULT_FORM)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [probingModels, setProbingModels] = useState(false)
  const [availableModels, setAvailableModels] = useState<string[]>([])

  const providerOptions = useMemo(
    () => [
      { value: "openai", label: tAccount("aiProviderOpenAI") },
      { value: "openai-response", label: tAccount("aiProviderOpenAIResponse") },
      { value: "gemini", label: tAccount("aiProviderGemini") },
      { value: "anthropic", label: tAccount("aiProviderAnthropic") }
    ],
    [tAccount]
  )

  useEffect(() => {
    probeVersion.current++
    setProbingModels(false)
    setAvailableModels([])
  }, [form.provider, form.api_key, form.endpoint])

  const loadConfig = useCallback(async () => {
    const version = ++loadVersion.current
    setLoadError("")
    setLoading(true)
    try {
      const nextConfig = await adapter.getConfig()
      if (version !== loadVersion.current) return
      setConfig(nextConfig)
      setForm(toForm(nextConfig))
    } catch (error: unknown) {
      if (version === loadVersion.current) setLoadError(getErrorMessage(error, t("aiConfigLoadFailed")))
    } finally {
      if (version === loadVersion.current) setLoading(false)
    }
  }, [adapter, t])

  useEffect(() => {
    if (open) void loadConfig()
    else {
      setForm(DEFAULT_FORM)
      setConfig(null)
      setAvailableModels([])
      setProbingModels(false)
    }
    return () => {
      loadVersion.current++
      probeVersion.current++
    }
  }, [loadConfig, open])

  const saveConfig = async () => {
    const models = parseAIModels(form.models)
    if (form.enabled) {
      if (!form.api_key.trim() && !config?.has_api_key) {
        toast.error(t("aiConfigAPIKeyRequired"))
        return
      }
      if (models.length === 0) {
        toast.error(t("aiConfigModelsRequired"))
        return
      }
    }

    setSaving(true)
    try {
      const apiKey = form.api_key.trim()
      const saved = await adapter.saveConfig({
        enabled: form.enabled,
        provider: form.provider,
        endpoint: form.endpoint.trim(),
        models,
        ...(apiKey ? { api_key: apiKey } : {})
      })
      setConfig(saved)
      setForm(toForm(saved))
      toast.success(t("aiConfigSaveSuccess"))
      await queryClient.invalidateQueries({ queryKey: adapter.queryKey ?? ["aiConfig"] })
      onSaved?.()
      onOpenChange(false)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("aiConfigSaveFailed")))
    } finally {
      setSaving(false)
    }
  }

  const probeModels = async () => {
    const version = ++probeVersion.current
    setAvailableModels([])
    setProbingModels(true)
    try {
      const apiKey = form.api_key.trim()
      const response = await adapter.probeModels({
        provider: form.provider,
        endpoint: form.endpoint.trim(),
        ...(apiKey ? { api_key: apiKey } : {})
      })
      if (version !== probeVersion.current) return
      const models = Array.from(new Set(response.models.map((model) => model.trim()).filter(Boolean)))
      setAvailableModels(models)
      if (models.length > 0) {
        toast.success(t("aiConfigProbeModelsSuccess", { count: models.length }))
      } else {
        toast.info(t("aiConfigProbeModelsEmpty"))
      }
    } catch (error: unknown) {
      if (version === probeVersion.current) toast.error(getErrorMessage(error, t("aiConfigProbeModelsFailed")))
    } finally {
      if (version === probeVersion.current) setProbingModels(false)
    }
  }

  return (
    <Popover open={open} onOpenChange={next => { if (!saving) onOpenChange(next) }}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        side={side}
        align={side === "right" ? "start" : "end"}
        sideOffset={8}
        className="flex w-[26rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border-border bg-popover p-0 shadow-lg"
      >
        <div className="border-b border-divider px-4 py-3">
          <div className="flex items-center gap-2">
            <Settings2 className="size-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">{t("aiConfigPanelTitle")}</h3>
          </div>
        </div>

        {loadError ? (
          <div role="alert" className="space-y-3 p-4 text-sm text-negative">
            <p className="break-words">{loadError}</p>
            <Button variant="outline" size="sm" onClick={() => void loadConfig()}>{common("retry")}</Button>
          </div>
        ) : loading || !config ? (
          <PageLoading className="min-h-0 py-12" />
        ) : (
          <SettingsPanel className="min-h-0 max-h-[70dvh] overflow-y-auto rounded-none border-0 scrollbar-custom">
            <div className="pb-4">
              <SettingsPanelToggle
                label={t("aiConfigEnabled")}
                checked={form.enabled}
                onCheckedChange={(checked) => setForm((current) => ({ ...current, enabled: checked }))}
                disabled={saving}
              />
            </div>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="assistant-ai-provider" className="text-xs">
                  {tAccount("aiProviderLabel")}
                </Label>
                <Select
                  value={form.provider}
                  onValueChange={(value) => setForm((current) => ({ ...current, provider: value }))}
                  disabled={saving}
                >
                  <SelectTrigger id="assistant-ai-provider" className="h-8 text-xs">
                    <SelectValue placeholder={tAccount("aiProviderPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {providerOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="assistant-ai-api-key" className="text-xs">
                    {tAccount("aiAPIKeyLabel")}
                  </Label>
                  <span className="text-[11px] text-muted-foreground">
                    {config.has_api_key ? tAccount("aiAPIKeySet") : tAccount("aiAPIKeyNotSet")}
                  </span>
                </div>
                <Input
                  id="assistant-ai-api-key"
                  type="password"
                  autoComplete="new-password"
                  spellCheck={false}
                  className="h-8 text-xs"
                  placeholder={tAccount("aiAPIKeyPlaceholder")}
                  value={form.api_key}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, api_key: event.target.value }))
                  }
                  disabled={saving}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="assistant-ai-endpoint" className="text-xs">
                  {tAccount("aiEndpointLabel")}
                </Label>
                <Input
                  id="assistant-ai-endpoint"
                  className="h-8 text-xs"
                  placeholder={tAccount("aiEndpointPlaceholder")}
                  value={form.endpoint}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, endpoint: event.target.value }))
                  }
                  disabled={saving}
                />
              </div>

              <AIModelSelector
                value={form.models}
                availableModels={availableModels}
                onChange={(value) => setForm((current) => ({ ...current, models: value }))}
                onProbe={() => void probeModels()}
                probing={probingModels}
                disabled={saving}
                compact
                labels={{
                  label: tAccount("aiModelsLabel"),
                  manualPlaceholder: tAccount("aiModelsPlaceholder"),
                  probe: t("aiConfigProbeModels"),
                  probing: t("aiConfigProbingModels"),
                  clear: t("aiConfigClearModels"),
                  selectPlaceholder: t("aiConfigModelSelectPlaceholder"),
                  selectSummary: (availableCount, selectedCount) =>
                    availableCount === 0 && selectedCount > 0
                      ? t("aiConfigModelSelectSelectedOnly", { selectedCount })
                      : t("aiConfigModelSelectSummary", { availableCount, selectedCount }),
                  noOptions: t("aiConfigModelSelectNoOptions"),
                  createModel: (value) => t("aiConfigModelSelectCreate", { value })
                }}
              />
            </div>

            <div className="mt-3 flex justify-end gap-2 border-t border-divider pt-3">
              <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>{t("cancel")}</Button>
              <Button type="button" size="sm" onClick={() => void saveConfig()} disabled={saving || probingModels}>
                {saving && <Loader2 className="mr-2 size-3.5 animate-spin" />}
                {t("aiConfigSaveButton")}
              </Button>
            </div>
          </SettingsPanel>
        )}
      </PopoverContent>
    </Popover>
  )
}
