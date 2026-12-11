import { useLayoutEffect, useState } from 'react'

/** Rows of one height in a scrolling element: the range `[first, end)` of the rows that show at
 * the scroll position, with `overscan` more on each side. */
export function rowRange(
  scrollTop: number,
  viewportHeight: number,
  count: number,
  rowHeight: number,
  overscan: number,
): [number, number] {
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan)
  const end = Math.min(count, Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan)
  return [Math.min(first, end), end]
}

/** Before the element has a height (not laid out yet), this many rows' worth is assumed. */
const UNMEASURED_ROWS = 24

/**
 * Follows the scroll position and height of the element given to the returned `attach` as its
 * ref, and names the rows to render. A long list then costs as much as the part that shows.
 */
export function useRowWindow(count: number, rowHeight: number, overscan = 6) {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [view, setView] = useState({ top: 0, height: 0 })

  useLayoutEffect(() => {
    if (!element) return
    const read = () =>
      setView((current) =>
        current.top === element.scrollTop && current.height === element.clientHeight
          ? current
          : { top: element.scrollTop, height: element.clientHeight },
      )
    read()
    const observer = new ResizeObserver(read)
    observer.observe(element)
    element.addEventListener('scroll', read, { passive: true })
    return () => {
      observer.disconnect()
      element.removeEventListener('scroll', read)
    }
  }, [element])

  const height = view.height || UNMEASURED_ROWS * rowHeight
  const [first, end] = rowRange(view.top, height, count, rowHeight, overscan)
  return { attach: setElement, first, end }
}
