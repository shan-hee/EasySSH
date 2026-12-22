import { hasFlag } from "country-flag-icons"
import { useEffect, useState, type ComponentType } from "react"

import { cn } from "@/lib/utils"

type FlagIconComponent = ComponentType<{ className?: string }>
type FlagPack = Record<string, FlagIconComponent | undefined>

let cachedFlagPack: FlagPack | null = null
let flagPackPromise: Promise<FlagPack> | null = null

function loadFlagPack(): Promise<FlagPack> {
  if (cachedFlagPack) return Promise.resolve(cachedFlagPack)
  if (!flagPackPromise) {
    flagPackPromise = import("country-flag-icons/react/3x2").then(mod => {
      cachedFlagPack = mod as unknown as FlagPack
      return cachedFlagPack
    })
  }
  return flagPackPromise
}

export function RegionFlag({
  code,
  className,
}: {
  code?: string | null
  className?: string
}) {
  const normalized = code?.trim().toUpperCase() ?? ""
  const supported = Boolean(normalized && hasFlag(normalized))
  const [pack, setPack] = useState<FlagPack | null>(() => cachedFlagPack)

  useEffect(() => {
    if (!supported || pack) return
    let cancelled = false
    void loadFlagPack().then(loaded => {
      if (!cancelled) setPack(loaded)
    })
    return () => { cancelled = true }
  }, [supported, pack])

  const FlagIcon = supported ? pack?.[normalized] : undefined

  return (
    <span
      className={cn("console-region-flag", className)}
      data-country={normalized || undefined}
      aria-hidden="true"
    >
      {FlagIcon ? <FlagIcon className="block size-full" /> : null}
    </span>
  )
}
