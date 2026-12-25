import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Plus } from "lucide-react"

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Input } from "@/components/ui/input"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export type CreatableComboboxOption = {
  value: string
  label?: ReactNode
  description?: ReactNode
  icon?: ReactNode
  searchValue?: string
}

type CreatableComboboxItem = {
  type: "option" | "create"
  value: string
  option?: CreatableComboboxOption
}

export interface CreatableComboboxProps {
  id?: string
  value: string
  onValueChange: (value: string) => void
  options: CreatableComboboxOption[]
  onSelect: (value: string) => void
  placeholder?: string
  emptyText?: ReactNode
  createLabel?: (value: string) => ReactNode
  allowCreate?: boolean
  leadingIcon?: ReactNode
  selectedContent?: ReactNode
  disabled?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  closeOnSelect?: boolean
  className?: string
  inputClassName?: string
  contentClassName?: string
  renderOption?: (option: CreatableComboboxOption) => ReactNode
}

const normalize = (value: string) => value.trim().toLowerCase()

export function CreatableCombobox({
  id,
  value,
  onValueChange,
  options,
  onSelect,
  placeholder,
  emptyText,
  createLabel,
  allowCreate = true,
  leadingIcon,
  selectedContent,
  disabled = false,
  open: controlledOpen,
  onOpenChange: onControlledOpenChange,
  closeOnSelect = true,
  className,
  inputClassName,
  contentClassName,
  renderOption,
}: CreatableComboboxProps) {
  const [internalOpen, setInternalOpen] = useState(false)
  const anchorRef = useRef<HTMLDivElement>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const query = value.trim()
  const open = controlledOpen ?? internalOpen
  const setOpen = (nextOpen: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(nextOpen)
    onControlledOpenChange?.(nextOpen)
  }

  const filteredOptions = useMemo(() => {
    const normalizedQuery = normalize(value)
    if (!normalizedQuery) {
      return options
    }

    return options.filter((option) => {
      const target = normalize(`${option.value} ${option.searchValue ?? ""}`)
      return target.includes(normalizedQuery)
    })
  }, [options, value])

  const canCreate = useMemo(() => {
    if (!allowCreate || !query) {
      return false
    }

    return !options.some((option) => normalize(option.value) === normalize(query))
  }, [allowCreate, options, query])

  const items = useMemo<CreatableComboboxItem[]>(() => {
    const optionItems = filteredOptions.map((option) => ({
      type: "option" as const,
      value: option.value,
      option,
    }))

    if (!canCreate) {
      return optionItems
    }

    return [
      ...optionItems,
      {
        type: "create" as const,
        value: query,
      },
    ]
  }, [canCreate, filteredOptions, query])

  const selectedCommandValue = activeIndex >= 0 ? items[activeIndex]?.value ?? "" : ""
  const isAnchorTarget = (target: EventTarget | null) => target instanceof Node && !!anchorRef.current?.contains(target)

  useEffect(() => {
    setActiveIndex(items.length > 0 ? 0 : -1)
  }, [items.length, value])

  const commit = (nextValue: string) => {
    const normalizedValue = nextValue.trim()
    if (!normalizedValue) return

    onSelect(normalizedValue)
    onValueChange("")
    if (closeOnSelect) setOpen(false)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setOpen(true)
      setActiveIndex((current) => {
        if (items.length === 0) return -1
        return current < items.length - 1 ? current + 1 : 0
      })
      return
    }

    if (event.key === "ArrowUp") {
      event.preventDefault()
      setOpen(true)
      setActiveIndex((current) => {
        if (items.length === 0) return -1
        return current > 0 ? current - 1 : items.length - 1
      })
      return
    }

    if (event.key === "Enter") {
      event.preventDefault()
      const activeItem = items[activeIndex]
      if (activeItem) {
        commit(activeItem.value)
      } else if (allowCreate) {
        commit(value)
      }
      return
    }

    if (event.key === "Escape") {
      event.preventDefault()
      setOpen(false)
    }
  }

  return (
    <Popover modal={false} open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div
          className={cn(
            "relative",
            selectedContent && "flex min-h-9 flex-wrap items-center gap-1 rounded-[var(--radius-md)] border border-input bg-background px-2 py-1",
            className,
          )}
          ref={anchorRef}
        >
          {leadingIcon && (
            <div className={cn(
              "pointer-events-none z-10 shrink-0 text-muted-foreground",
              selectedContent ? "ms-0.5" : "absolute left-3 top-1/2 -translate-y-1/2",
            )}>
              {leadingIcon}
            </div>
          )}
          {selectedContent}
          <Input
            id={id}
            value={value}
            onChange={(event) => {
              onValueChange(event.target.value)
              setOpen(true)
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            disabled={disabled}
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            className={cn(
              selectedContent && "h-7 w-auto min-w-20 flex-1 border-0 bg-transparent px-1 py-0 shadow-none focus-visible:ring-0",
              leadingIcon && !selectedContent && "pl-9",
              inputClassName,
            )}
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => {
          const target = event.target
          if (isAnchorTarget(target)) {
            event.preventDefault()
          }
        }}
        onFocusOutside={(event) => {
          const target = event.target
          if (isAnchorTarget(target)) {
            event.preventDefault()
          }
        }}
        onInteractOutside={(event) => {
          const target = event.target
          if (isAnchorTarget(target)) {
            event.preventDefault()
          }
        }}
        className={cn(
          "w-[var(--radix-popover-trigger-width)] overflow-hidden p-0",
          contentClassName
        )}
      >
        <Command shouldFilter={false} disablePointerSelection value={selectedCommandValue}>
          <CommandList className="max-h-52">
            {items.length === 0 ? (
              <CommandEmpty>{emptyText}</CommandEmpty>
            ) : (
              <CommandGroup>
                {items.map((item, index) => (
                  <CommandItem
                    key={`${item.type}-${item.value}`}
                    value={item.value}
                    onMouseMove={() => setActiveIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onSelect={() => commit(item.value)}
                    className={cn(
                      "gap-2 data-[selected=true]:bg-transparent data-[selected=true]:text-foreground",
                      index === activeIndex && "!bg-accent !text-accent-foreground"
                    )}
                  >
                    {item.type === "create" ? (
                      <>
                        <Plus className="h-3.5 w-3.5 text-muted-foreground" />
                        <span className="truncate">
                          {createLabel ? createLabel(item.value) : item.value}
                        </span>
                      </>
                    ) : item.option ? (
                      renderOption ? (
                        renderOption(item.option)
                      ) : (
                        <>
                          {item.option.icon}
                          <span className="truncate">
                            {item.option.label ?? item.option.value}
                          </span>
                          {item.option.description && (
                            <span className="ml-auto truncate text-xs text-muted-foreground">
                              {item.option.description}
                            </span>
                          )}
                        </>
                      )
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
