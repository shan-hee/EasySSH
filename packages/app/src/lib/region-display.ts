const regionDisplayCache = new Map<string, Intl.DisplayNames | null>()

function getRegionDisplayNames(locale: string): Intl.DisplayNames | null {
  const key = locale || "zh-CN"
  if (regionDisplayCache.has(key)) {
    return regionDisplayCache.get(key) ?? null
  }
  try {
    const formatter = new Intl.DisplayNames([key], { type: "region" })
    regionDisplayCache.set(key, formatter)
    return formatter
  } catch {
    regionDisplayCache.set(key, null)
    return null
  }
}

/**
 * 将 ISO 3166-1 两位国家/地区代码转换为当前界面语言的可读地区名，回退至后端提供的英文名称。
 */
export function formatRegionName(
  countryCode: string | undefined | null,
  fallbackRegion: string | undefined | null,
  locale: string,
): string {
  const code = countryCode?.trim().toUpperCase()
  if (code && /^[A-Z]{2}$/.test(code)) {
    const formatted = getRegionDisplayNames(locale)?.of(code)
    if (formatted && formatted.toUpperCase() !== code) {
      return formatted
    }
  }
  return fallbackRegion?.trim() || code || ""
}
