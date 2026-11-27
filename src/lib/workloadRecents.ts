/**
 * Recently compared groups for Workload Compare — a per-viewer, per-device
 * convenience in localStorage (the shareable URL is the durable record).
 * Every read is validated and every access is wrapped: storage can be blocked,
 * full, or hold junk from an older build, and none of that may break the page.
 */

import { MAX_PEOPLE } from './workloadDerive'

const MAX_RECENTS = 5
const keyFor = (viewerUid: string) => `workloadRecents:${viewerUid}`

export interface RecentGroup {
  uids: string[]
  at: number
}

export function readRecents(viewerUid: string | null | undefined): RecentGroup[] {
  if (!viewerUid) return []
  try {
    const raw = localStorage.getItem(keyFor(viewerUid))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (g): g is RecentGroup =>
          !!g &&
          Array.isArray((g as RecentGroup).uids) &&
          (g as RecentGroup).uids.every((u) => typeof u === 'string' && u.length > 0) &&
          typeof (g as RecentGroup).at === 'number',
      )
      .map((g) => ({ uids: g.uids.slice(0, MAX_PEOPLE), at: g.at }))
      .filter((g) => g.uids.length > 0)
      .slice(0, MAX_RECENTS)
  } catch {
    return []
  }
}

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',')

/** Put this group at the top; an identical set (any order) replaces its old entry. */
export function pushRecent(viewerUid: string | null | undefined, uids: string[]): RecentGroup[] {
  if (!viewerUid || uids.length < 2) return readRecents(viewerUid)
  const next = [
    { uids: uids.slice(0, MAX_PEOPLE), at: Date.now() },
    ...readRecents(viewerUid).filter((g) => !sameSet(g.uids, uids)),
  ].slice(0, MAX_RECENTS)
  try {
    localStorage.setItem(keyFor(viewerUid), JSON.stringify(next))
  } catch {
    // Storage blocked or full — recents are a nicety; carry on without them.
  }
  return next
}
