import { type RefObject, useLayoutEffect, useRef } from 'react'
import { cn } from '@/lib/utils'

/**
 * Keeps an element's text on one line by stepping its font size down from `max` px
 * to `min` px. At `min`, `overflow: 'wrap'` lets a text that still does not fit
 * wrap after all; otherwise it stays on one line for an ellipsis to cut. Pass what
 * the element shows as `content`: a new text is re-fitted even when the box keeps
 * its width.
 */
export function useFitText<T extends HTMLElement>({
  max,
  min,
  content,
  overflow = 'ellipsis',
}: {
  max: number
  min: number
  content: unknown
  overflow?: 'ellipsis' | 'wrap'
}): RefObject<T | null> {
  const ref = useRef<T>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new text must be re-fitted; the box keeps its width, so the observer would not fire
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fitToBox = () => {
      let size = max
      el.style.whiteSpace = 'nowrap'
      el.style.fontSize = `${size}px`
      while (size > min && el.scrollWidth > el.clientWidth) {
        size = Math.max(min, size - 0.5)
        el.style.fontSize = `${size}px`
      }
      if (overflow === 'wrap' && el.scrollWidth > el.clientWidth) el.style.whiteSpace = 'normal'
    }
    fitToBox()
    // The box can change width (sidebar resize, web font arriving) after the first fit.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fitToBox)
    observer?.observe(el)
    return () => observer?.disconnect()
  }, [content, max, min, overflow])

  return ref
}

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
  const ref = useFitText<HTMLSpanElement>({ max, min, content: text })
  return (
    <span ref={ref} title={text} className={cn('block min-w-0 truncate whitespace-nowrap', className)}>
      {text}
    </span>
  )
}
