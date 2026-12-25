import { useLayoutEffect, useMemo, useRef } from "react"
import { useTranslation } from "react-i18next"
import { Tag, X } from "lucide-react"

import { CreatableCombobox } from "@/components/ui/creatable-combobox"

interface ServerTagComboboxProps {
  id?: string
  value: string
  placeholder: string
  selectedTags: string[]
  availableTags: string[]
  createLabel: (tag: string) => string
  onValueChange: (value: string) => void
  onAddTag: (tag: string) => void
  onRemoveTag: (tag: string) => void
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
}

export function ServerTagCombobox({
  id,
  value,
  placeholder,
  selectedTags,
  availableTags,
  createLabel,
  onValueChange,
  onAddTag,
  onRemoveTag,
  expanded,
  onExpandedChange,
}: ServerTagComboboxProps) {
  const { t } = useTranslation("servers")
  const tagsRef = useRef<HTMLSpanElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    const tags = tagsRef.current
    const toggle = toggleRef.current
    const viewport = tags?.closest<HTMLElement>("[data-radix-scroll-area-viewport]")
    const fields = tags?.closest("fieldset")
    if (!tags || !toggle || !viewport || !fields) return

    const buttons = Array.from(tags.querySelectorAll("button"))
    const show = (count: number) => {
      buttons.forEach((button, index) => { button.hidden = index >= count })
      toggle.hidden = !expanded && count === buttons.length
      toggle.textContent = expanded
        ? t("quickFormTagsCollapse")
        : t("quickFormTagsMore", { count: buttons.length - count })
    }

    const fit = () => {
      show(buttons.length)
      if (expanded || viewport.scrollHeight <= viewport.clientHeight) return

      // 按实际换行找出能放下的最长前缀，计数按钮和输入框一起参与排版。
      let low = 0
      let high = buttons.length - 1
      while (low < high) {
        const mid = Math.ceil((low + high) / 2)
        show(mid)
        if (viewport.scrollHeight <= viewport.clientHeight) low = mid
        else high = mid - 1
      }
      show(low)
    }

    fit()
    if (expanded) return
    const observer = new ResizeObserver(fit)
    observer.observe(viewport)
    observer.observe(fields)
    return () => observer.disconnect()
  }, [expanded, selectedTags, t])

  const normalizedSelectedTags = useMemo(
    () => new Set(selectedTags.map((tag) => tag.trim().toLowerCase()).filter(Boolean)),
    [selectedTags]
  )

  const options = useMemo(() => {
    const seen = new Set<string>()

    return availableTags
      .map((tag) => tag.trim())
      .filter(Boolean)
      .filter((tag) => {
        const normalizedTag = tag.toLowerCase()
        if (seen.has(normalizedTag) || normalizedSelectedTags.has(normalizedTag)) {
          return false
        }
        seen.add(normalizedTag)
        return true
      })
      .map((tag) => ({
        value: tag,
        label: tag,
        icon: <Tag className="h-3.5 w-3.5 text-muted-foreground" />,
      }))
  }, [availableTags, normalizedSelectedTags])

  const commitTag = (tag: string) => {
    const normalizedTag = tag.trim()
    if (!normalizedTag) return

    onAddTag(normalizedTag)
    onValueChange("")
  }

  return (
    <CreatableCombobox
      id={id}
      value={value}
      onValueChange={onValueChange}
      options={options}
      onSelect={commitTag}
      placeholder={placeholder}
      emptyText={t("quickFormTagsEmpty")}
      createLabel={createLabel}
      leadingIcon={<Tag className="h-4 w-4" />}
      selectedContent={
        <>
          <span ref={tagsRef} className="contents">
          {selectedTags.map(tag => (
            <button
              key={tag}
              type="button"
              title={tag}
              aria-label={t("removeTag", { tag })}
              className="inline-flex max-w-full items-center gap-1 rounded-[var(--radius-sm)] bg-muted/70 px-1.5 py-0.5 text-xs text-foreground hover:bg-surface-hover"
              onMouseDown={event => event.preventDefault()}
              onClick={() => onRemoveTag(tag)}
            >
              <span className="max-w-40 truncate">{tag}</span>
              <X className="size-3 shrink-0 text-muted-foreground" />
            </button>
          ))}
          </span>
          {selectedTags.length > 0 && (
            <button
              ref={toggleRef}
              type="button"
              aria-expanded={expanded}
              className="inline-flex shrink-0 items-center rounded-[var(--radius-sm)] bg-muted/70 px-2 py-0.5 text-xs tabular-nums text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
              onMouseDown={event => event.preventDefault()}
              onClick={() => onExpandedChange(!expanded)}
            />
          )}
        </>
      }
    />
  )
}
