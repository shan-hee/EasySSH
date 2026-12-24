import { useState, type FormEvent } from "react"
import { SlidersHorizontal } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { previewMCPAccess, type MCPAccessSettings } from "@/lib/ai-mcp-preview"

const limits = [
  { key: "calls_per_minute", min: 10, max: 1000 },
  { key: "max_concurrent_tasks", min: 1, max: 64 },
  { key: "max_batch_targets", min: 1, max: 200 },
] as const

export function MCPAccessDialog({ settings }: { settings: MCPAccessSettings }) {
  const { t } = useTranslation("automation")
  const [open, setOpen] = useState(false)

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const next = { ...settings, oauth_enabled: data.has("oauth_enabled") }
    for (const { key } of limits) next[key] = Number(data.get(key))
    previewMCPAccess(next)
    setOpen(false)
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <SlidersHorizontal />{t("accessSettings.title")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("accessSettings.title")}</DialogTitle>
          <DialogDescription>{t("accessSettings.preview")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={apply} className="space-y-5">
          <div className="flex items-center gap-3">
            <Label className="flex-1" htmlFor="mcp-oauth">{t("accessSettings.oauth")}</Label>
            <Switch id="mcp-oauth" name="oauth_enabled" defaultChecked={settings.oauth_enabled} />
          </div>
          <fieldset className="space-y-3">
            <legend className="w-full border-t border-divider pt-4 text-xs font-medium text-muted-foreground">
              {t("accessSettings.limits")}
            </legend>
            {limits.map(({ key, min, max }) => (
              <div key={key} className="flex items-center justify-between gap-4">
                <Label htmlFor={key}>{t(`accessSettings.${key}`)}</Label>
                <Input id={key} name={key} type="number" required min={min} max={max}
                  defaultValue={settings[key]} className="w-24 shrink-0 tabular-nums" />
              </div>
            ))}
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">{t("common:cancel")}</Button>
            </DialogClose>
            <Button type="submit">{t("accessSettings.apply")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
