import { useEffect, useMemo, useState } from "react"
import { Check, Loader2, Search, X } from "lucide-react"

import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button"
import { FormDialogHint } from "@/components/ui/form-dialog"
import { Label } from "@/components/ui/label"
import { CreatableCombobox } from "@/components/ui/creatable-combobox"
import { cn } from "@/lib/utils"

export interface AIModelSelectorLabels {
  label: string
  manualPlaceholder: string
  description?: string
  probe: string
  probing: string
  clear: string
  selectPlaceholder: string
  selectSummary: (availableCount: number, selectedCount: number) => string
  noOptions: string
  createModel: (value: string) => string
}

interface AIModelSelectorProps {
  value: string
  availableModels: string[]
  onChange: (value: string) => void
  onProbe: () => void
  probing?: boolean
  disabled?: boolean
  compact?: boolean
  labels: AIModelSelectorLabels
}

export function parseAIModels(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(",")
        .map((model) => model.trim())
        .filter(Boolean),
    ),
  )
}

export function AIModelSelector({
  value,
  availableModels,
  onChange,
  onProbe,
  probing = false,
  disabled = false,
  compact = false,
  labels,
}: AIModelSelectorProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const selectedModels = useMemo(() => parseAIModels(value), [value])
  const modelOptions = useMemo(
    () => Array.from(new Set([...availableModels, ...selectedModels])).sort((a, b) => a.localeCompare(b)),
    [availableModels, selectedModels],
  )
  useEffect(() => {
    if (availableModels.length > 0) {
      setOpen(true)
    }
  }, [availableModels.length])

  const setSelectedModels = (models: string[]) => {
    onChange(Array.from(new Set(models.map((model) => model.trim()).filter(Boolean))).join(","))
  }

  const toggleModel = (model: string, checked: boolean) => {
    setSelectedModels(
      checked
        ? [...selectedModels, model]
        : selectedModels.filter((selected) => selected !== model),
    )
  }

  return (
    <div className={cn("space-y-3", compact && "space-y-2")}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Label className={cn(compact && "text-xs")}>{labels.label}</Label>
          {labels.description && (
            <FormDialogHint ariaLabel={labels.description}>{labels.description}</FormDialogHint>
          )}
        </div>
        <div className="flex items-center gap-1">
          <TooltipIconButton
            type="button"
            tooltip={probing ? labels.probing : labels.probe}
            className={cn("text-muted-foreground hover:text-foreground", compact && "size-6")}
            onClick={onProbe}
            disabled={disabled || probing}
          >
            {probing ? <Loader2 className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
          </TooltipIconButton>
          {selectedModels.length > 0 && (
            <TooltipIconButton
              type="button"
              tooltip={labels.clear}
              className="text-destructive hover:text-destructive"
              onClick={() => setSelectedModels([])}
              disabled={disabled}
            >
              <X className="size-3.5" />
            </TooltipIconButton>
          )}
        </div>
      </div>

      <CreatableCombobox
        value={query}
        onValueChange={setQuery}
        options={modelOptions.map((model) => ({ value: model, label: model }))}
        onSelect={(model) => toggleModel(model, !selectedModels.includes(model))}
        placeholder={labels.manualPlaceholder}
        emptyText={labels.noOptions}
        createLabel={labels.createModel}
        leadingIcon={<Check className="size-4" />}
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen)
          if (!nextOpen) setQuery("")
        }}
        closeOnSelect={false}
        className={cn(compact && "text-xs")}
        inputClassName={cn(compact && "text-xs")}
        selectedContent={selectedModels.map((model) => (
          <button
            key={model}
            type="button"
            title={model}
            aria-label={`${labels.clear} ${model}`}
            disabled={disabled}
            className="inline-flex max-w-full items-center gap-1 rounded-[var(--radius-sm)] bg-muted/70 px-1.5 py-0.5 font-mono text-xs text-foreground hover:bg-surface-hover"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => toggleModel(model, false)}
          >
            <span className="max-w-40 truncate">{model}</span>
            <X className="size-3 shrink-0 text-muted-foreground" />
          </button>
        ))}
        disabled={disabled}
      />
    </div>
  )
}
