// HIVE tender-intelligence prototype — data contracts.
//
// These mirror the JSON the document-reading pipeline produced from the three
// RFPs and the company repository (see src/demo/data/*.json). Nothing here
// touches Firestore: the prototype is a self-contained, read-only walkthrough.

export type Basis = 'S' | 'C' | 'A'

export interface Sourced {
  value: string
  pageClause: string
  basis: Basis
}

export type SnapshotKey =
  | 'referenceNo'
  | 'authority'
  | 'department'
  | 'title'
  | 'projectType'
  | 'portal'
  | 'submissionMode'
  | 'eventDate'
  | 'venue'
  | 'estimatedBudget'
  | 'tenderFee'
  | 'emd'
  | 'emdExemption'
  | 'performanceSecurity'
  | 'consortiumAllowed'
  | 'projectDuration'
  | 'bidValidityDays'
  | 'corrigenda'

export interface ImportantDate {
  event: string
  date: string
  time: string
  pageClause: string
}

export interface EvaluationComponent {
  criteria: string
  marks: string
  pageClause: string
  howScored: string
}

export interface Evaluation {
  method: string
  technicalWeightage: string
  financialWeightage: string
  minTechnicalScore: string
  pageClause: string
  components: EvaluationComponent[]
  presentationRequired: boolean
  presentationDetails: string
  presentationPageClause: string
}

export interface EligibilityItem {
  requirement: string
  asStated: string
  pageClause: string
  mandatory: boolean
}

export interface DisqualificationItem {
  clause: string
  whatTenderSays: string
  pageClause: string
}

export interface TechnicalSpec {
  item: string
  specification: string
  deliverable: string
  sla: string
  pageClause: string
}

export interface FinancialItem {
  item: string
  details: string
  amount: string
  pageClause: string
  basis: Basis
}

export type DocumentCategory =
  | 'statutory'
  | 'financial'
  | 'experience'
  | 'declaration'
  | 'bid-form'
  | 'technical'
  | 'other'

export interface RequiredDocument {
  document: string
  formatAnnexure: string
  pageClause: string
  mandatory: boolean
  category: DocumentCategory
}

export interface PreBidQuery {
  query: string
  pageClause: string
  reason: string
}

export interface MissingUnclear {
  issue: string
  type: 'Missing' | 'Unclear' | 'Contradictory'
  pageClause: string
  impact: string
  action: string
}

export type RiskCategory = 'Eligibility' | 'Commercial' | 'Legal' | 'Technical' | 'Timeline'
export type Severity = 'High' | 'Medium' | 'Low'

export interface Risk {
  risk: string
  pageClause: string
  category: RiskCategory | string
  severity: Severity
  mitigation: string
}

export interface KeyClause {
  label: string
  quote: string
  pageClause: string
}

export interface Verification {
  field: string
  before: string
  after: string
  reason: string
}

export interface RfpReport {
  id: string
  sourceFile: string
  pages: number
  oneLine: string
  snapshot: Record<SnapshotKey, Sourced>
  importantDates: ImportantDate[]
  evaluation: Evaluation
  eligibility: {
    company: EligibilityItem[]
    experience: EligibilityItem[]
    financial: EligibilityItem[]
    other: EligibilityItem[]
  }
  disqualification: DisqualificationItem[]
  scope: {
    summary: string
    components: string[]
    technicalSpecs: TechnicalSpec[]
  }
  financial: FinancialItem[]
  documentsRequired: RequiredDocument[]
  creativeChecklist: { twoD: string[]; threeD: string[]; video: string[] }
  productionChecklist: string[]
  presentationStructure: string[]
  preBidQueries: PreBidQuery[]
  missingUnclear: MissingUnclear[]
  winningStrategy: string[]
  risks: Risk[]
  keyClauses: KeyClause[]
  verification?: Verification[]
}

// ── Assessment (eligibility + plan) ────────────────────────────────────────

export type Verdict = 'GO' | 'CONDITIONAL GO' | 'NO-GO'
export type ComplianceStatus = 'Compliant' | 'Non-Compliant' | 'Needs Verification'
export type DocStatus = 'Have' | 'Missing' | 'Expired' | 'In Progress' | 'To Prepare'
export type TaskPriority = 'critical' | 'high' | 'normal'
export type TaskKind =
  | 'documentation'
  | 'finance'
  | 'creative'
  | '3d'
  | 'video'
  | 'copy'
  | 'presentation'
  | 'submission'
  | 'coordination'
  | 'production'

export interface IneligibilityReason {
  criterion: string
  required: string
  weHave: string
  pageClause: string
  fixable: boolean
  howToFix: string
}

export interface ComplianceRow {
  requirement: string
  pageClause: string
  mandatory: boolean
  ourEvidence: string
  evidenceRefs: string[]
  status: ComplianceStatus
  remarks: string
}

export interface MatchingWorkOrder {
  client: string
  description: string
  amountInr: number | null
  date: string
  whyItCounts: string
}

export interface ThresholdCheck {
  threshold: string
  met: boolean | 'unknown'
  evidence: string
}

export interface FinancialCheck {
  requirement: string
  required: string
  actual: string
  met: boolean | 'unknown'
  note: string
}

export interface DocumentChecklistRow {
  document: string
  requiredBy: string
  formatAnnexure: string
  mandatory: boolean
  status: DocStatus
  repositoryId: string | null
  owner: string
  note: string
  autoAttached: boolean
}

export interface TimelineItem {
  milestone: string
  date: string
  daysFromNow: number
  kind: 'tender' | 'internal' | 'event'
  critical: boolean
}

export interface ScoreComponent {
  criteria: string
  max: number | null
  expected: number | null
  basis: string
}

export interface PlannedTask {
  id: string
  title: string
  description: string
  team: string
  assigneeRole: string
  due: string
  priority: TaskPriority
  dependsOn: string[]
  kind: TaskKind
  autoGenerated: boolean
  sourceSection: string
}

export interface GoNoGoFactor {
  factor: string
  assessment: string
  remarks: string
}

export interface Assessment {
  rfpId: string
  verdict: Verdict
  eligible: boolean
  confidence: number
  eligibilityScore: number
  headline: string
  whyInOneParagraph: string
  ineligibilityReasons: IneligibilityReason[]
  conditions: string[]
  complianceMatrix: ComplianceRow[]
  experienceMatch: {
    similarWorkDefinition: string
    matchingWorkOrders: MatchingWorkOrder[]
    thresholdsMet: ThresholdCheck[]
  }
  financialMatch: FinancialCheck[]
  documentChecklist: DocumentChecklistRow[]
  vertical: { name: string; rationale: string; workType: string[]; projectType: string }
  presentation: {
    required: boolean
    when: string
    deadline: string
    prepareBy: string
    format: string
    weightage: string
    structure: string[]
  }
  timeline: TimelineItem[]
  scoreForecast: {
    method: string
    technicalWeightage: string
    components: ScoreComponent[]
    expectedTotal: string
    minimum: string
    note: string
  }
  tasks: PlannedTask[]
  topRisks: Risk[]
  winningStrategy: string[]
  goNoGoFactors: GoNoGoFactor[]
  nextSteps: { action: string; owner: string; due: string }[]
  aiNarrative: {
    ingest: string
    parse: string
    extract: string
    match: string
    eligibility: string
    classify: string
    plan: string
  }
}

// ── Company profile + repository ───────────────────────────────────────────

export type RepositoryDocType = 'statutory' | 'financial' | 'experience' | 'declaration' | 'hr'

export interface RepositoryDoc {
  id: string
  name: string
  file: string
  type: RepositoryDocType
  issuedOn: string
  validTill: string
  pages: number
  extractable: boolean
  notes: string
}

export interface FinancialYear {
  fy: string
  revenueFromOperationsLakhs: number | null
  otherIncomeLakhs: number | null
  totalIncomeLakhs: number | null
  profitBeforeTaxLakhs: number | null
  profitAfterTaxLakhs: number | null
  netWorthLakhs: number | null
  totalAssetsLakhs: number | null
  confidence: 'high' | 'medium' | 'low'
  source: string
}

export interface CompanyProfile {
  legalName: string
  formerName: string
  cin: string
  pan: string
  gstin: string
  gstState: string
  gstRegistrationDate: string
  gstCertificateIssuedOn: string
  constitution: string
  incorporationDate: string
  registeredOffice: string
  corporateOffice: string
  yearsInOperation: string
  directors: { name: string; designation: string; din: string }[]
  keyPeople: { name: string; designation: string; qualification: string; experienceYears: string }[]
  manpower: { inHouseProfessionals: string; claims: string[] }
  financials: FinancialYear[]
  averageTurnoverLakhs: { years: string[]; value: number | null; basis: Basis; note: string }
  auditor: { firm: string; frn: string; partner: string; membershipNo: string; udin: string; date: string; place: string }
  turnoverCertificate: { present: boolean; issuedBy: string; date: string; coversFYs: string[]; note: string }
  capabilities: string[]
  repository: RepositoryDoc[]
  dataQualityIssues: string[]
}

export interface WorkOrder {
  sno: number
  client: string
  clientShort: string
  clientType: string
  workOrderNo: string
  date: string
  fy: string
  description: string
  amountRaw: string
  amountInr: number | null
  amountIsRateContract: boolean
  completionCertificate: boolean
  status: string
  duration: string
  tags: string[]
}

export interface ExperienceCategory {
  category: string
  sourceFile: string
  workOrders: WorkOrder[]
  aggregates: {
    count: number
    totalInr: number
    largestInr: number
    largestClient: string
    withCompletionCertificate: number
    byClientType: Record<string, number>
    byFy: Record<string, { count: number; totalInr: number }>
  }
}

export interface Experience {
  categories: ExperienceCategory[]
  overall: {
    count: number
    totalInr: number
    distinctClients: number
    fyRange: string
    topClients: { client: string; orders: number; totalInr: number }[]
    govtShare: string
  }
  notes: string[]
}

export interface Gaps {
  sufficient: boolean
  verdictSentence: string
  whatTheDocsDoCover: string[]
  missingCompanyDocuments: {
    document: string
    whyNeeded: string
    whichTendersAskForIt: string[]
    typicalFrequency: string
    priority: 'P0' | 'P1' | 'P2'
  }[]
  dataQualityIssues: { issue: string; file: string; impact: string; fix: string }[]
  informationNotInAnyDocument: { item: string; whyNeeded: string; whereItComesFrom: string }[]
  perTender: { rfpId: string; undecidable: string[]; decidableNow: string[] }[]
  structuredProfileNeeded: { field: string; example: string; why: string }[]
  recommendedRepositoryModel: string[]
}

// ── Feed (what the ingestion layer pulled in) ──────────────────────────────

export type SourcePlatform = 'tendertiger' | 'gem' | 'cppp' | 'pranit' | 'email'

export interface FeedSource {
  platform: SourcePlatform
  /** Aggregators mirror a primary portal; we show both so the trail is honest. */
  mirrorOf?: Exclude<SourcePlatform, 'tendertiger' | 'email'>
  url?: string
  capturedAt: string
  sender?: string
  subject?: string
}

export interface SourceDocument {
  documentId: string
  /** D1, D2… as the report cites them (D1 pages are cited as plain p.N). */
  label: string
  name: string
  role: string
  roleLabel: string
  pages: number
  sizeMb: number
  title: string
  amends: string
}

export interface FeedItem {
  id: string
  kind: 'tender' | 'enquiry'
  source: FeedSource
  title: string
  authority: string
  referenceNo: string
  category: string
  relevance: number
  matchedKeywords: string[]
  attachment?: { name: string; pages: number; sizeMb: number }
  /** Live mode: every tender-side file uploaded (RFP, corrigenda, GeM sheet, BoQ…), in reading order. */
  sourceDocuments?: SourceDocument[]
  deadline?: string
  estimatedValue?: string
  emd?: string
  /** Enquiries have no RFP yet — the AI's holding note. */
  note?: string
}

export interface TenderBundle {
  feed: FeedItem
  report: RfpReport
  assessment: Assessment
}
