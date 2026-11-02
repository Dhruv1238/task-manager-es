import type { FeedItem, SourcePlatform } from './types'

/**
 * The simulated "now". Every countdown, overdue flag and task due date in the
 * prototype is measured from this instant so the walkthrough stays coherent
 * no matter when it is opened. 22 Sep 2026 is the day the ESTIC RFP was
 * issued; the PSB GeM bid landed the evening before and POWERGRID's IFB is
 * twelve days old — all three deadlines are still ahead.
 */
export const DEMO_NOW = new Date('2026-09-22T10:30:00+05:30')

export const SOURCE_META: Record<
  SourcePlatform,
  { label: string; short: string; description: string; tone: string }
> = {
  tendertiger: {
    label: 'TenderTiger',
    short: 'TT',
    description: 'Aggregator — mirrors CPPP, state portals and PSU e-tender sites',
    tone: 'orange',
  },
  gem: {
    label: 'GeM',
    short: 'GeM',
    description: 'Government e-Marketplace — bids pulled directly from the portal',
    tone: 'success',
  },
  cppp: {
    label: 'CPPP',
    short: 'CPPP',
    description: 'Central Public Procurement Portal (eprocure.gov.in)',
    tone: 'info',
  },
  pranit: {
    label: 'PRANIT',
    short: 'PR',
    description: 'POWERGRID e-procurement portal (etender.powergrid.in)',
    tone: 'accent',
  },
  email: {
    label: 'Email',
    short: '@',
    description: 'Enquiries and RFPs received on the tenders@ inbox',
    tone: 'pink',
  },
}

export const FEED: FeedItem[] = [
  {
    id: 'estic',
    kind: 'tender',
    source: {
      platform: 'tendertiger',
      mirrorOf: 'cppp',
      url: 'https://www.niist.res.in/tenders',
      capturedAt: '2026-09-22T09:12:00+05:30',
    },
    title:
      'Selection of Agency for Event Management Consultancy services and for organizing the Emerging Science, Technology and Innovation Conclave (ESTIC-2026)',
    authority: 'CSIR-National Institute for Interdisciplinary Science and Technology (CSIR-NIIST)',
    referenceNo: 'CSIR-NIIST/2026-27/ESTIC-01',
    category: 'Event Management · Conference',
    relevance: 0.96,
    matchedKeywords: ['event management', 'conclave', 'Bharat Mandapam', 'exhibition', 'creative presentation'],
    attachment: { name: 'Tender-1.pdf', pages: 72, sizeMb: 1.09 },
    deadline: '2026-10-06T17:00:00+05:30',
    emd: '₹30,00,000',
  },
  {
    id: 'psb',
    kind: 'tender',
    source: {
      platform: 'gem',
      url: 'https://bidplus.gem.gov.in',
      capturedAt: '2026-09-21T18:40:00+05:30',
    },
    title: 'Empanelment of Event Management Agencies / Hiring of AR-VR Services for Events (Custom Bid for Services)',
    authority: 'Punjab & Sind Bank — Head Office IT Department (Ministry of Finance, DFS)',
    referenceNo: 'GEM/2026/B/8063511',
    category: 'Event Management · AR/VR · Empanelment',
    relevance: 0.91,
    matchedKeywords: ['event management', 'empanelment', 'AR/VR', 'exhibition', 'bank'],
    attachment: { name: '16_Complete Tender Document.pdf', pages: 51, sizeMb: 1.81 },
    deadline: '2026-10-05T17:00:00+05:30',
  },
  {
    id: 'powergrid',
    kind: 'tender',
    source: {
      platform: 'tendertiger',
      mirrorOf: 'pranit',
      url: 'https://etender.powergrid.in',
      capturedAt: '2026-09-10T11:05:00+05:30',
    },
    title: 'Empanelment of Multimedia Advertising Agencies for Corporate Centre and RHQs',
    authority: 'Power Grid Corporation of India Ltd (POWERGRID)',
    referenceNo: 'RFx No. 5001001080',
    category: '360° Advertising · Empanelment',
    relevance: 0.88,
    matchedKeywords: ['advertising agency', 'empanelment', 'multimedia', 'creative', 'media planning'],
    attachment: { name: '10_Tender Document.pdf', pages: 67, sizeMb: 0.67 },
    deadline: '2026-10-12T11:00:00+05:30',
  },
  {
    id: 'email-enquiry',
    kind: 'enquiry',
    source: {
      platform: 'email',
      capturedAt: '2026-09-22T08:05:00+05:30',
      sender: 'corporate.events@client-domain.example',
      subject: 'RFP — Annual Day & Awards Night 2026 (event management partner)',
    },
    title: 'Annual Day & Awards Night 2026 — event management partner (inbound enquiry)',
    authority: 'Inbound enquiry · sample for the email connector',
    referenceNo: 'Email · no reference yet',
    category: 'Event Management · Corporate',
    relevance: 0.74,
    matchedKeywords: ['event management', 'awards night', 'stage', 'AV'],
    note:
      'No RFP attached. Kieth replied asking for the scope document and submission date, and parked the enquiry until the attachment arrives.',
  },
]

export const WATCH_PROFILE = {
  keywords: [
    'event management',
    'exhibition / pavilion',
    'conference / conclave',
    'advertising agency empanelment',
    'media planning',
    'AR / VR experiential',
    'annual report design & print',
    'coffee table book',
    'branding & signage',
    'video / AV production',
  ],
  excluded: ['civil works', 'catering only', 'security services', 'IT hardware'],
  minRelevance: 0.7,
}

export const CONNECTORS: {
  platform: SourcePlatform
  status: 'connected' | 'syncing' | 'planned'
  lastSync: string
  detail: string
}[] = [
  { platform: 'tendertiger', status: 'connected', lastSync: '2026-09-22T09:12:00+05:30', detail: '1,284 listings scanned · 2 relevant' },
  { platform: 'gem', status: 'connected', lastSync: '2026-09-22T09:10:00+05:30', detail: '412 bids scanned · 1 relevant' },
  { platform: 'cppp', status: 'connected', lastSync: '2026-09-22T09:08:00+05:30', detail: 'Mirrored via TenderTiger' },
  { platform: 'pranit', status: 'connected', lastSync: '2026-09-22T09:08:00+05:30', detail: 'Mirrored via TenderTiger' },
  { platform: 'email', status: 'connected', lastSync: '2026-09-22T08:05:00+05:30', detail: 'tenders@ inbox · 1 new enquiry' },
]
