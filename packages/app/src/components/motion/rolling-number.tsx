import { memo, useLayoutEffect, useRef } from "react"
import { motionEase } from "@/lib/motion"

// 接收单个非负读数，保留中英文界面的千分位、小数精度和单位。
function splitReading(text: string) {
  const parts = /^(\D*)(\d+(?:,\d{3})*)(\.\d+)?(\D*)$/.exec(text)
  if (!parts) return null
  const [, prefix, integer, fraction = "", unit] = parts
  const whole = integer.replaceAll(",", "")
  return { prefix, integer, whole, fraction, unit, value: Number(whole + fraction) }
}

export const RollingNumber = memo(function RollingNumber({ value }: { value: number | string }) {
  const reading = splitReading(String(value))
  const previous = useRef(reading)
  const root = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const before = previous.current
    previous.current = reading
    if (!root.current || !before || !reading || before.value === reading.value ||
      before.unit !== reading.unit || before.prefix !== reading.prefix ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    // 方向由整个数值决定，进位时 9 → 0 也向上滚。连续采样只替换终点，不排队。
    const offset = reading.value > before.value ? 100 : -100
    for (const digit of root.current.querySelectorAll<HTMLElement>("[data-place]")) {
      const place = Number(digit.dataset.place)
      const from = place >= 0 ? before.whole.at(-1 - place) : before.fraction[-place]
      if (from === digit.textContent || digit.hasAttribute("data-from")) continue
      digit.dataset.from = from ?? ""
      digit.style.setProperty("--digit-offset", -offset + "%")
      const animation = digit.animate(
        [{ transform: "translateY(" + offset + "%)" }, { transform: "translateY(0)" }],
        { duration: 240, easing: "cubic-bezier(" + motionEase.join(",") + ")" },
      )
      animation.onfinish = animation.oncancel = () => {
        delete digit.dataset.from
        digit.style.removeProperty("--digit-offset")
      }
    }
  }, [reading])

  if (!reading) return <>{value}</>
  const { prefix, integer, fraction, unit } = reading
  let place = reading.whole.length
  return (
    <span key={prefix + unit} ref={root} className="rolling-number tabular-nums">
      {prefix}
      {Array.from(integer + fraction, char => {
        if (char === "." || char === ",") return char
        place -= 1
        return <span key={place} className="inline-grid overflow-clip"><span data-place={place}>{char}</span></span>
      })}
      {unit}
    </span>
  )
})
