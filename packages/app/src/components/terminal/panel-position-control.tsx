import { PanelLeft, PanelRight, PanelTop, PanelBottom, Check } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import type { TerminalPanelPosition } from "@/stores/tab-ui-store"

const icons = { left: PanelLeft, right: PanelRight, top: PanelTop, bottom: PanelBottom }

export function PanelPositionControl({ position, onChange }: {
  position: TerminalPanelPosition
  onChange: (position: TerminalPanelPosition) => void
}) {
  const { t } = useTranslation("terminal")
  const Current = icons[position]
  const label = t("panelPosition")
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-7 text-muted-foreground data-[state=open]:bg-surface-selected"
          aria-label={label} title={label}>
          <Current className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {(Object.keys(icons) as TerminalPanelPosition[]).map(value => {
          const Icon = icons[value]
          return (
            <DropdownMenuItem key={value} onSelect={() => onChange(value)}>
              <Icon />{t(`panelPosition_${value}`)}
              {value === position && <Check className="ml-auto" />}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
