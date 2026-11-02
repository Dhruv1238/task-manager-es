import { DEMO_NOW } from '../data/feed'

/**
 * The instant every countdown, "x ago" label and the bid-pack date are measured
 * from. Static mode never calls `setDemoNow`, so it stays on the frozen
 * DEMO_NOW exactly as before. Live mode (VITE_HIVE_AI_URL set) moves it to the
 * service's `/api/meta` clock: the DataProvider sets it before the first page
 * renders and again on every full refresh.
 */
let current: Date = DEMO_NOW

export function demoNow(): Date {
  return current
}

export function setDemoNow(next: Date): void {
  if (!Number.isNaN(next.getTime())) current = next
}
