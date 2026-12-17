import { useLayoutEffect, useRef } from 'react'
import { cn } from '@/lib/utils'

/**
 * One line of text that shrinks to fit its box: from `max` px down to `min` px, and
 * past that it ends in an ellipsis, with the full text on hover. Give it a fixed
 * line height so the row keeps its height as the size changes.
 */
export function FitText({
  text,
  max = 18,
  min = 12,
  className,
}: {
  text: string
  max?: number
  min?: number
  className?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new text must be re-fitted; the box keeps its width, so the observer would not fire
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      let size = max
      el.style.fontSize = `${size}px`
      while (size > min && el.scrollWidth > el.clientWidth) {
        size = Math.max(min, size - 0.5)
        el.style.fontSize = `${size}px`
      }
    }
    fit()
    // The box can change width (sidebar resize, web font arriving) after the first fit.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    observer?.observe(el)
    return () => observer?.disconnect()
  }, [text, max, min])

  return (
    <span ref={ref} title={text} className={cn('block min-w-0 truncate whitespace-nowrap', className)}>
      {text}
    </span>
  )
}
