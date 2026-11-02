import { useEffect, useRef, useState } from 'react'

export const PAGE_W = 794
export const PAGE_H = 1123

/** Width-driven scale for paper pages inside a pane: one observer per pane. */
export function usePaneScale<T extends HTMLElement>(fallback = 0.6) {
  const ref = useRef<T>(null)
  const [scale, setScale] = useState(fallback)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width
      if (w > 0) setScale(Math.min(1, w / PAGE_W))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, scale] as const
}
