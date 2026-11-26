import { createContext, useContext } from 'react'
import type {
  AssessmentVersion,
  CategoryOption,
  CompanyFact,
  GateSummary,
  OpenQuestion,
  PackFiles,
  ServerPack,
  SubmissionChecklist,
  TenderCategories,
  TenderOutcome,
  TenderSummary,
  AuthoredDocument,
} from '../api/types'
import type { CompanyProfile, Experience, FeedItem, Gaps, TenderBundle } from './types'
import { BUNDLES, COMPANY, EXPERIENCE, GAPS, getBundle, getFeedItem } from './index'
import { DEMO_NOW, FEED } from './feed'

/** Live mode only: the feedback-loop state the service keeps beside a tender's bundle. */
export interface TenderExtras {
  /** Open first, as the service orders them. */
  questions: OpenQuestion[]
  facts: CompanyFact[]
  /** Newest first. */
  versions: AssessmentVersion[]
  pack: ServerPack | null
  gate: GateSummary | null
  /** The recorded bid outcome, and what Kieth learned from it. */
  outcome: TenderOutcome | null
  lessons: string[]
  /** The latest server-generated PDF / Word bid pack. */
  packFiles: PackFiles | null
  /** The documents HIVE drafted for the pack (latest version per pack key). */
  documents: AuthoredDocument[]
  /** The latest built submission covers (portal-sized PDF parts). */
  /** What is left to do by hand before submitting; null until fetched. */
  checklist: SubmissionChecklist | null
  /** A person's category input beside Kieth's pick; null on a service that predates categories. */
  categories: TenderCategories | null
}

export const NO_EXTRAS: TenderExtras = {
  questions: [],
  facts: [],
  versions: [],
  pack: null,
  gate: null,
  outcome: null,
  lessons: [],
  packFiles: null,
  documents: [],
  checklist: null,
  categories: null,
}

/**
 * Everything the pages read: the static JSON in static mode, the hive-intel
 * service in live mode (see DataProvider). Pages call `useData()` instead of
 * importing the constants so the two modes share one code path.
 */
export interface DemoData {
  live: boolean
  /** The clock countdowns are measured from (DEMO_NOW, or the service's `/api/meta` now). */
  now: Date
  /** True for the static walkthrough and for a service running on a frozen clock. */
  clockFrozen: boolean
  /** Live: the service has a company logo for the pack letterhead (static mode: never). */
  brandLogo: boolean
  /** Live: the company's tender categories from `/api/meta` ([] in static mode and on an older service). */
  categories: CategoryOption[]
  feed: FeedItem[]
  /** Tenders with a full report + assessment, in feed order. */
  bundles: TenderBundle[]
  getBundle: (id: string | undefined) => TenderBundle | undefined
  getFeedItem: (id: string | undefined) => FeedItem | undefined
  /** Live mode only: the service's view of one tender (status, latest run, counts). */
  getSummary: (id: string | undefined) => TenderSummary | undefined
  company: CompanyProfile
  experience: Experience
  gaps: Gaps
  summaries: TenderSummary[]
  /** False until the first live load lands; always true in static mode. */
  loaded: boolean
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  refreshTender: (slug: string) => Promise<void>
  /** Live mode: questions, facts, versions and pack for one tender (undefined in static mode). */
  getExtras: (id: string | undefined) => TenderExtras | undefined
  /** Live mode: apply a local change (an answer that just landed) before the next refetch. */
  patchExtras: (id: string, fn: (x: TenderExtras) => TenderExtras) => void
}

const noop = async () => {}

export const STATIC_DATA: DemoData = {
  live: false,
  now: DEMO_NOW,
  clockFrozen: true,
  brandLogo: false,
  categories: [],
  feed: FEED,
  bundles: BUNDLES,
  getBundle,
  getFeedItem,
  getSummary: () => undefined,
  company: COMPANY,
  experience: EXPERIENCE,
  gaps: GAPS,
  summaries: [],
  loaded: true,
  loading: false,
  error: null,
  refresh: noop,
  refreshTender: noop,
  getExtras: () => undefined,
  patchExtras: () => {},
}

export const DataCtx = createContext<DemoData>(STATIC_DATA)

export function useData(): DemoData {
  return useContext(DataCtx)
}
