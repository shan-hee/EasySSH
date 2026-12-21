type CatalogPage<T> = { data: T[]; total: number; total_pages?: number }

/** Complete a picker or a local facet list without duplicating IDs across pages. */
export async function readCatalog<T extends { id: string }>(
  loadPage: (page: number) => Promise<CatalogPage<T>>,
  signal?: AbortSignal,
) {
  const entries = new Map<string, T>()
  for (let page = 1; ; page++) {
    signal?.throwIfAborted()
    const result = await loadPage(page)
    signal?.throwIfAborted()
    const previous = entries.size
    for (const entry of result.data ?? []) entries.set(entry.id, entry)
    if (entries.size === previous || entries.size >= result.total || (result.total_pages && page >= result.total_pages)) break
  }
  return Array.from(entries.values())
}
