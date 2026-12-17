
import { useTranslation } from "react-i18next"
import type { FieldValues, Path, UseFormReturn } from "react-hook-form"
import { FormInput, FormSelect } from "@/components/settings/form-field"
import { useSettingsForm } from "@/hooks/settings/use-settings-form"
import { basicInfoSchema } from "@/schemas/settings/system-config.schema"
import { settingsApi } from "@/lib/api/settings"
import { SettingsLoading } from "@/components/settings/settings-loading"
import { useSystemConfig } from "@/contexts/system-config-context"
import { loadSystemBasicSettings } from "@/lib/dashboard-query-options"

export function BasicTab() {
  const { t } = useTranslation("settingsSystemBasic")
  const { refreshConfig } = useSystemConfig()
  const languageOptions = [
    { label: t("languageZhCN"), value: "zh-CN" },
    { label: t("languageEnUS"), value: "en-US" },
  ]

  const timezoneOptions = [
    { label: t("timezoneAsiaShanghai"), value: "Asia/Shanghai" },
    { label: t("timezoneAsiaTokyo"), value: "Asia/Tokyo" },
    { label: t("timezoneAsiaHongKong"), value: "Asia/Hong_Kong" },
    { label: t("timezoneAmericaNewYork"), value: "America/New_York" },
    { label: t("timezoneAmericaLosAngeles"), value: "America/Los_Angeles" },
    { label: t("timezoneEuropeLondon"), value: "Europe/London" },
    { label: t("timezoneEuropeParis"), value: "Europe/Paris" },
    { label: t("timezoneUTC"), value: "UTC" },
  ]

  const dateFormatOptions = [
    { label: "YYYY-MM-DD HH:mm:ss", value: "YYYY-MM-DD HH:mm:ss" },
    { label: "YYYY/MM/DD HH:mm:ss", value: "YYYY/MM/DD HH:mm:ss" },
    { label: "DD/MM/YYYY HH:mm:ss", value: "DD/MM/YYYY HH:mm:ss" },
    { label: "MM/DD/YYYY HH:mm:ss", value: "MM/DD/YYYY HH:mm:ss" },
    { label: "YYYY-MM-DD", value: "YYYY-MM-DD" },
    { label: "DD-MM-YYYY", value: "DD-MM-YYYY" },
  ]

  const { form, isLoading } = useSettingsForm({
    cacheKey: "system-basic",
    schema: basicInfoSchema,
    loadFn: loadSystemBasicSettings,
    saveFn: async (data) => {
      await settingsApi.saveBasicInfo(data)
      await refreshConfig()
    },
  })

  if (isLoading) {
    return <SettingsLoading />
  }

  const logoUrl = form.watch("system_logo")
  const faviconUrl = form.watch("system_favicon")
  const selectedFormat = form.watch("date_format")
  const timezone = form.watch("default_timezone")
  const example = selectedFormat ? formatPreview(selectedFormat, timezone) : ""

  return (
    <div className="space-y-7">
      <section className="space-y-3.5">
        <h3 className="text-sm font-semibold">{t("brandingGroup")}</h3>
        <div className="grid items-start gap-x-5 gap-y-4 @2xl/settings:grid-cols-2 @4xl/settings:grid-cols-3">
          <FormInput form={form} name="system_name" label={t("fieldSystemName")} description={t("fieldSystemNameDesc")} required placeholder="EasySSH" className="@2xl/settings:col-span-2 @4xl/settings:col-span-1" />
          <ImageUrlField form={form} name="system_logo" label={t("fieldSystemLogo")} placeholder="https://example.com/logo.svg" url={logoUrl} previewClassName="h-10" />
          <ImageUrlField form={form} name="system_favicon" label={t("fieldFavicon")} placeholder="https://example.com/favicon.ico" url={faviconUrl} previewClassName="h-6" />
        </div>
      </section>
      <section className="space-y-3.5">
        <h3 className="text-sm font-semibold">{t("regionalGroup")}</h3>
        <div className="grid gap-x-5 gap-y-4 @2xl/settings:grid-cols-3">
          <FormSelect form={form} name="default_language" label={t("fieldDefaultLanguage")} description={t("fieldDefaultLanguageDesc")} required options={languageOptions} />
          <FormSelect form={form} name="default_timezone" label={t("fieldDefaultTimezone")} description={t("fieldDefaultTimezoneDesc")} required options={timezoneOptions} />
          <FormSelect form={form} name="date_format" label={t("fieldDateFormat")} description={example ? t("dateFormatPreview", { value: example }) : undefined} required options={dateFormatOptions} />
        </div>
      </section>
    </div>
  )
}

function formatPreview(format: string, timezone?: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone || "UTC",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date())
    const tokens = { YYYY: "year", MM: "month", DD: "day", HH: "hour", mm: "minute", ss: "second" } as const
    return format.replace(/YYYY|MM|DD|HH|mm|ss/g, token =>
      parts.find(part => part.type === tokens[token as keyof typeof tokens])?.value ?? token)
  } catch {
    return ""
  }
}

// Previews any user-provided image URL next to its field; broken images hide themselves.
function ImageUrlField<T extends FieldValues>({ form, name, label, placeholder, url, previewClassName }: {
  form: UseFormReturn<T>
  name: Path<T>
  label: string
  placeholder: string
  url?: string
  previewClassName: string
}) {
  return (
    <div className="flex min-w-0 items-end gap-3">
      <FormInput form={form} name={name} label={label} type="url" placeholder={placeholder} className="min-w-0 flex-1" />
      {url && <img key={url} src={url} alt="" className={`mb-1.5 w-auto max-w-20 shrink-0 object-contain ${previewClassName}`} onError={(event) => { event.currentTarget.style.display = "none" }} />}
    </div>
  )
}
