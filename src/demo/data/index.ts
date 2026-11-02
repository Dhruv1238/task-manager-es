import type { Assessment, CompanyProfile, Experience, FeedItem, Gaps, RfpReport, TenderBundle } from './types'
import { FEED } from './feed'
import companyJson from './json/company.json'
import experienceJson from './json/experience.json'
import gapsJson from './json/gaps.json'
import rfpEstic from './json/rfp-estic.json'
import rfpPowergrid from './json/rfp-powergrid.json'
import rfpPsb from './json/rfp-psb.json'
import assessEstic from './json/assessment-estic.json'
import assessPowergrid from './json/assessment-powergrid.json'
import assessPsb from './json/assessment-psb.json'

/**
 * Static data produced by the document-reading pipeline (three RFPs read in
 * full, verified against the source, then assessed against the company
 * repository). The JSON is cast rather than validated: it was generated to
 * these contracts and ships with the prototype.
 */
// A file the pipeline has not produced yet is staged as {"__stub": true};
// treat it as absent so the rest of the prototype keeps working.
function real<T>(json: unknown): T | undefined {
  return json && typeof json === 'object' && !('__stub' in (json as object)) ? (json as T) : undefined
}

const EMPTY_GAPS: Gaps = {
  sufficient: false,
  verdictSentence: '',
  whatTheDocsDoCover: [],
  missingCompanyDocuments: [],
  dataQualityIssues: [],
  informationNotInAnyDocument: [],
  perTender: [],
  structuredProfileNeeded: [],
  recommendedRepositoryModel: [],
}

export const COMPANY = companyJson as unknown as CompanyProfile
export const EXPERIENCE = experienceJson as unknown as Experience
export const GAPS = real<Gaps>(gapsJson) ?? EMPTY_GAPS

const REPORTS: Record<string, RfpReport> = {
  estic: rfpEstic as unknown as RfpReport,
  powergrid: rfpPowergrid as unknown as RfpReport,
  psb: rfpPsb as unknown as RfpReport,
}

const ASSESSMENTS: Record<string, Assessment | undefined> = {
  estic: real<Assessment>(assessEstic),
  powergrid: real<Assessment>(assessPowergrid),
  psb: real<Assessment>(assessPsb),
}

export const BUNDLES: TenderBundle[] = FEED.flatMap((f) => {
  const report = REPORTS[f.id]
  const assessment = ASSESSMENTS[f.id]
  return f.kind === 'tender' && report && assessment ? [{ feed: f, report, assessment }] : []
})

export function getBundle(id: string | undefined): TenderBundle | undefined {
  return BUNDLES.find((b) => b.feed.id === id)
}

export function getFeedItem(id: string | undefined): FeedItem | undefined {
  return FEED.find((f) => f.id === id)
}

/**
 * The bid-submission deadline the report names, falling back to the feed.
 * RFPs list many "last dates" (queries, hard-copy EMD, grace extensions);
 * only the bid-closing event counts.
 */
export function submissionDeadline(bundle: TenderBundle): string | undefined {
  const EXCLUDE = /quer|clarif|hard.?copy|physical|emd|extension|extended|download|opening|validity|presentation/i
  const INCLUDE = /submission|closing|bid end|last date/i
  const ISO = /^\d{4}-\d{2}-\d{2}/
  const hit = bundle.report.importantDates.find(
    (x) => INCLUDE.test(x.event) && !EXCLUDE.test(x.event) && ISO.test(x.date),
  )
  return hit?.date ?? bundle.feed.deadline
}
