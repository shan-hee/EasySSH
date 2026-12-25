
import * as React from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { FormDialogHint } from "@/components/ui/form-dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

export interface PrivateKeyInputProps {
  id?: string
  inputRef?: React.Ref<HTMLTextAreaElement>
  label?: string
  hint?: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  required?: boolean
  placeholder?: string
  errorText?: string
  className?: string
  accept?: string
  allowDragDrop?: boolean
}

function likelyPrivateKey(text: string) {
  if (!text || typeof text !== "string") return false
  const markers = [
    "BEGIN OPENSSH PRIVATE KEY",
    "BEGIN RSA PRIVATE KEY",
    "BEGIN PRIVATE KEY",
    "BEGIN EC PRIVATE KEY",
  ]
  return markers.some((m) => text.includes(m))
}

export function PrivateKeyInput({
  id = "privateKey",
  inputRef,
  label,
  hint,
  value,
  onChange,
  disabled = false,
  required,
  placeholder,
  errorText,
  className,
  accept,
  allowDragDrop = true,
}: PrivateKeyInputProps) {
  const { t: tServers } = useTranslation("servers")
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const [dragActive, setDragActive] = React.useState(false)
  const [revealed, setRevealed] = React.useState(false)
  const [readError, setReadError] = React.useState(false)
  const readerRef = React.useRef<FileReader | null>(null)
  React.useEffect(() => () => readerRef.current?.abort(), [])
  const warning = !value.trim() || likelyPrivateKey(value)
    ? null
    : tServers(/^(?:ssh-|ecdsa-sha2-|sk-)/.test(value.trim()) ? "formPrivateKeyPublicKeyWarning" : "formPrivateKeyWarning")

  const labelText = label ?? tServers("formPrivateKeyLabel")
  const placeholderText =
    placeholder ?? tServers("formPrivateKeyPlaceholder")

  const readFile = (file: File) => {
    readerRef.current?.abort()
    const reader = new FileReader()
    readerRef.current = reader
    setReadError(false)
    setRevealed(false)
    reader.onerror = () => setReadError(true)
    reader.onload = () => {
      const text = String(reader.result ?? "")
      onChange(text)
    }
    reader.readAsText(file)
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      readFile(file)
    }
    // 允许选择相同文件时也能再次触发
    e.target.value = ""
  }

  const handleDragOver = (e: React.DragEvent) => {
    if (!allowDragDrop || disabled) return
    e.preventDefault()
    setDragActive(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    if (!allowDragDrop || disabled) return
    e.preventDefault()
    setDragActive(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    if (!allowDragDrop || disabled) return
    e.preventDefault()
    setDragActive(false)
    const file = e.dataTransfer.files?.[0]
    if (file) {
      readFile(file)
    }
  }

  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Label htmlFor={id} className="text-xs font-medium">
            {labelText}
            {required ? " *" : ""}
          </Label>
          {hint && <FormDialogHint ariaLabel={hint}>{hint}</FormDialogHint>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="ghost" size="sm" aria-pressed={revealed}
            disabled={disabled} onClick={() => setRevealed(!revealed)}>
            {tServers(revealed ? "privateKeyHide" : "privateKeyShow")}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            disabled={disabled}
            onChange={handleFileChange}
            accept={accept}
            className="hidden"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
            aria-label={tServers("formPrivateKeyFileAria")}
          >
            {tServers("formPrivateKeyFileButton")}
          </Button>
        </div>
      </div>

      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "min-w-0 rounded-md border transition-colors focus-within:ring-2 focus-within:ring-ring/40",
          dragActive ? "ring-2 ring-primary border-ring" : "border-input"
        )}
      >
        <Textarea
          ref={inputRef}
          required={required}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          data-bwignore="true"
          id={id}
          placeholder={revealed ? placeholderText : tServers("privateKeyPaste")}
          value={!revealed && value ? "••••••••••••••••" : value}
          onBeforeInput={event => { if (!revealed) event.preventDefault() }}
          onPaste={event => {
            if (disabled || revealed) return
            event.preventDefault()
            readerRef.current?.abort()
            setReadError(false)
            onChange(event.clipboardData.getData("text/plain"))
          }}
          onChange={(e) => {
            if (!revealed) return
            readerRef.current?.abort()
            setReadError(false)
            onChange(e.target.value)
          }}
          rows={revealed ? 8 : 4}
          className="min-w-0 max-w-full field-sizing-fixed resize-y font-mono text-sm border-0 focus-visible:ring-0 focus-visible:ring-offset-0"
        />
      </div>

      {readError && <p role="alert" className="text-sm text-negative">{tServers("privateKeyReadError")}</p>}
      {errorText ? (
        <p className="text-sm text-destructive">{errorText}</p>
      ) : warning ? (
        <p className="text-xs text-caution">{warning}</p>
      ) : null}
    </div>
  )
}
