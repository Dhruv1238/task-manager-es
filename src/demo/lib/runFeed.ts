import { useMemo } from 'react'
import type { TenderSummary } from '../api/types'
import type { FeedItem, TenderBundle } from '../data/types'
import { useData } from '../data/useData'

/**
 * Live mode: has this tender actually been run? True once a run started
 * (queued/running), a report exists, or a run failed. The service's seeded
 * samples (status "ingested", never run) and the e-mail enquiry are not.
 */
export function hasRun(summary: TenderSummary | undefined): boolean {
  if (!summary || summary.kind !== 'tender') return false
  return summary.status !== 'ingested' || summary.latestRun != null
}

/**
 * What the Command Center and the Pipeline list. Static mode: the whole walkthrough feed.
 * Live mode: only the tenders that have been run on the service.
 */
export function useRunFeed(): { feed: FeedItem[]; bundles: TenderBundle[] } {
  const { live, feed, bundles, summaries } = useData()
  return useMemo(() => {
    if (!live) return { feed, bundles }
    const ran = new Set(summaries.filter(hasRun).map((s) => s.slug))
    return { feed: feed.filter((f) => ran.has(f.id)), bundles: bundles.filter((b) => ran.has(b.feed.id)) }
  }, [live, feed, bundles, summaries])
}
