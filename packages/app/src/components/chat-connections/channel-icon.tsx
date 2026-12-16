import { BotMessageSquare, Send } from "lucide-react"
import type { ChatConnection } from "@/lib/api/chat-connections"

export function ChannelIcon({ provider, size = "md" }: {
  provider: ChatConnection["provider"]
  size?: "sm" | "md" | "lg"
}) {
  const Icon = provider === "telegram" ? Send : BotMessageSquare
  return <Icon aria-hidden className={size === "lg" ? "size-5 shrink-0" : "size-4 shrink-0"} />
}
