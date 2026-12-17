export function downloadJson(rows: readonly unknown[], filePrefix: string) {
  const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = `${filePrefix}-${Date.now()}.json`
  a.click()
  URL.revokeObjectURL(url)
}
