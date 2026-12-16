
import { Button } from "@/components/ui/button"
import { AlertTriangle, RefreshCw, Home } from "lucide-react"
import { useTranslation } from "react-i18next"

interface ErrorFallbackProps {
  error: Error & { digest?: string }
  reset: () => void
  title?: string
  description?: string
  showHomeButton?: boolean
}

/**
 * 通用错误回退组件
 * 可在任何错误边界中复用
 */
export function ErrorFallback({
  error,
  reset,
  title,
  description,
  showHomeButton = true,
}: ErrorFallbackProps) {
  const { t: tErrors } = useTranslation("errors")

  const finalTitle = title ?? tErrors("defaultTitle")
  const finalDescription = description ?? tErrors("defaultDescription")

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
      <section role="alert" className="w-full max-w-md space-y-4">
        <header className="space-y-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-5 shrink-0 text-negative" />
            <h1 className="text-xl font-semibold">{finalTitle}</h1>
          </div>
          <p className="text-sm leading-6 text-muted-foreground">{finalDescription}</p>
        </header>
        <div className="space-y-4">
          <div className="max-h-52 overflow-auto rounded-md bg-muted p-3">
            <p className="break-all font-mono text-xs leading-5 text-muted-foreground">
              {error.message || tErrors("unknownError")}
            </p>
            {error.digest && (
              <p className="mt-2 text-xs text-muted-foreground">
                {tErrors("errorId", { id: error.digest })}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={reset} className="flex-1">
              <RefreshCw className="size-4" />
              {tErrors("retryButton")}
            </Button>
            {showHomeButton && (
              <Button variant="outline" onClick={() => (window.location.href = "/dashboard")}>
                <Home className="size-4" />
                {tErrors("homeButton")}
              </Button>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}
