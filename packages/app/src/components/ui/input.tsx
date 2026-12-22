import { Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import * as React from "react"

import { cn } from "@/lib/utils"
import {
  formControlBaseClassName,
  formControlFocusClassName,
  formControlInvalidClassName,
} from "@/components/ui/form-control"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground h-9 w-full min-w-0 rounded-md border px-3 py-1 text-base file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none md:text-sm",
        formControlBaseClassName,
        formControlFocusClassName,
        formControlInvalidClassName,
        className
      )}
      {...props}
    />
  )
}

type SearchInputProps = Omit<React.ComponentProps<"input">, "type"> & {
  clearAction?: { label: string; onClear: () => void }
}

export function SearchInput({ ref, className, id, name, clearAction, ...props }: SearchInputProps) {
  const generatedId = React.useId()
  const input = React.useRef<HTMLInputElement>(null)
  const setRef = React.useCallback(
    (node: HTMLInputElement | null) => {
      input.current = node
      if (typeof ref === "function") ref(node)
      else if (ref) ref.current = node
    },
    [ref],
  )
  return (
    <div className={cn("relative h-8 w-full min-w-0 pointer-coarse:min-h-10", className)}>
      <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input ref={setRef} type="search" id={id ?? generatedId} name={name ?? "search"}
        className={cn("h-full ps-8", clearAction && "pe-9 [&::-webkit-search-cancel-button]:hidden")} {...props} />
      {clearAction && !!props.value && (
        <Button type="button" size="icon-sm" variant="ghost" disabled={props.disabled}
          className="absolute end-0.5 top-1/2 -translate-y-1/2"
          aria-label={clearAction.label} title={clearAction.label}
          onClick={() => { clearAction.onClear(); input.current?.focus({ preventScroll: true }) }}>
          <X />
        </Button>
      )}
    </div>
  )
}

export { Input }
