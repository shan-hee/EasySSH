import * as React from "react"
import { Search, X } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

export interface SearchInputProps extends Omit<React.ComponentProps<"input">, "size" | "type"> {
  size?: "sm" | "default"
  wrapperClassName?: string
  clearable?: boolean
  onClear?: () => void
  onValueChange?: (value: string) => void
}

/**
 * 统一搜索输入框原语：自带前置放大镜图标、可选清除按钮，并自动补齐 id/name 以满足表单无障碍规范。
 */
export function SearchInput({
  id,
  name,
  size = "default",
  value,
  onChange,
  onValueChange,
  onClear,
  clearable = true,
  className,
  wrapperClassName,
  disabled,
  ...props
}: SearchInputProps) {
  const autoId = React.useId()
  const { t } = useTranslation("common")
  const resolvedId = id ?? `search-${autoId.replace(/:/g, "")}`
  const resolvedName = name ?? resolvedId
  const hasValue = typeof value === "string" ? value.length > 0 : Boolean(value)
  const showClear = clearable && hasValue && !disabled && Boolean(onClear || onValueChange || onChange)

  const handleClear = React.useCallback(() => {
    if (onClear) {
      onClear()
      return
    }
    if (onValueChange) {
      onValueChange("")
      return
    }
    if (onChange) {
      onChange({ target: { value: "" }, currentTarget: { value: "" } } as React.ChangeEvent<HTMLInputElement>)
    }
  }, [onChange, onClear, onValueChange])

  const handleChange = React.useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      onChange?.(event)
      onValueChange?.(event.target.value)
    },
    [onChange, onValueChange],
  )

  return (
    <div className={cn("relative min-w-0", wrapperClassName)}>
      <Search
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground",
          size === "sm" ? "left-2.5 size-3.5" : "left-3 size-4",
        )}
      />
      <Input
        id={resolvedId}
        name={resolvedName}
        type="search"
        value={value}
        disabled={disabled}
        onChange={handleChange}
        className={cn(
          "[&::-webkit-search-cancel-button]:hidden",
          size === "sm" ? "h-8 pl-8 text-sm" : "h-9 pl-9",
          showClear ? "pr-8" : "pr-3",
          className,
        )}
        {...props}
      />
      {showClear && (
        <button
          type="button"
          onClick={handleClear}
          aria-label={t("clear", { defaultValue: "清除" })}
          className="absolute right-1.5 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      )}
    </div>
  )
}
