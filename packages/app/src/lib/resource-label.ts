const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export function resourceIds(value: string) {
  const ids = value.split(",").map(part => part.trim())
  return ids.every(id => uuid.test(id)) ? ids : []
}

export function resourceLabel(value?: string) {
  const label = value?.trim() ?? ""
  return resourceIds(label).length || /^[0-9a-f]{32,64}$/i.test(label) ? "" : label
}
