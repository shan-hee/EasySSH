import { useState } from "react"
import { Check, CirclePlus } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

export function DataTableFacetedFilter({ title, values, onValuesChange, options, single = false }: {
  title: string
  values: string[]
  onValuesChange: (values: string[]) => void
  options: { label: string; value: string }[]
  single?: boolean
}) {
  const { t } = useTranslation("common")
  const [open, setOpen] = useState(false)
  const selected = new Set(values)
  const summary = values.length > 2
    ? t("tableFilterSelected", { count: values.length })
    : values.map(value => options.find(item => item.value === value)?.label || value).join(" · ")

  function toggle(value: string) {
    if (single) {
      onValuesChange(selected.has(value) ? [] : [value])
      setOpen(false)
    } else {
      onValuesChange(selected.has(value) ? values.filter(item => item !== value) : [...values, value])
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="max-w-full">
          <CirclePlus />{title}
          {summary && <Badge variant="secondary" className="max-w-44 min-w-0 shrink" title={summary}>
            <span className="truncate">{summary}</span>
          </Badge>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 max-w-[calc(100vw-2rem)] p-0" align="start">
        <Command>
          <CommandInput aria-label={title} placeholder={title} />
          <CommandList>
            <CommandEmpty>{t("tableFilterEmpty")}</CommandEmpty>
            <CommandGroup>
              {options.map(option => (
                <CommandItem key={option.value} value={option.value} keywords={[option.label]}
                  aria-label={selected.has(option.value) ? t("filterChecked", { name: option.label }) : option.label}
                  onSelect={() => toggle(option.value)}>
                  <Check className={selected.has(option.value) ? "shrink-0" : "invisible shrink-0"} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{option.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            {values.length > 0 && <>
              <CommandSeparator />
              <CommandGroup>
                <CommandItem onSelect={() => { onValuesChange([]); setOpen(false) }} className="justify-center">
                  {t("tableClearFilters")}
                </CommandItem>
              </CommandGroup>
            </>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
