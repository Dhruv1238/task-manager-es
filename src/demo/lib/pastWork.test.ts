import { describe, expect, it, vi } from 'vitest'
import type { PastWorkChoiceInput, PastWorkCriterion, ProofSpec, ProofSpecInput } from '../api/types'
import {
  INITIAL_PAST_WORK,
  MEETS_LABEL,
  NO_BLOCK_CHOICES,
  OPEN_ALL_UP_TO,
  addFamily,
  addHint,
  blockOpenByDefault,
  blockSummary,
  certificateKindLabel,
  clientName,
  clientTypesLabel,
  commitChoice,
  createBlockMemory,
  describeFailure,
  embeddedProof,
  evidenceLabel,
  failureOf,
  familyLabel,
  fmtRupees,
  fyStart,
  isBlockOpen,
  jobDateLabel,
  jobYear,
  minValueInRange,
  minValueLabel,
  neededLine,
  normalizeCriterion,
  normalizeJob,
  normalizeJobFacets,
  normalizePastWork,
  normalizePick,
  normalizeSpec,
  orderLinkLabel,
  orderNoLabel,
  parseInrInput,
  pastWorkOutage,
  pastWorkReducer,
  pastWorkSummary,
  pinBody,
  reloadOnDismiss,
  removeBody,
  removeFamily,
  resetSpecBody,
  restoreBody,
  sameSpec,
  saveOutcomeUnknown,
  setClientTypes,
  setMinValue,
  setNeedsCertificate,
  setSince,
  shortValue,
  specBody,
  specChips,
  specSummary,
  specToWire,
  splitCriteria,
  splitWarnings,
  swapBody,
  valueCaption,
  type PastWorkAction,
  type PastWorkState,
} from './pastWork'

// Every client, order and amount below is made up.

const SPEC: ProofSpec = {
  label: 'Three similar works of Rs 3 Cr each',
  families: ['social-media-digital'],
  minValueInr: 30_000_000,
  valueScope: 'service',
  since: '2023-04-01',
  clientTypes: ['central-govt', 'state-govt', 'psu', 'autonomous-body'],
  count: 3,
  needsCertificate: true,
  keywords: ['international'],
}
/** SPEC as a PUT sends it: no label. */
const { label: _label, ...SPEC_WIRE } = SPEC
void _label
const WIRE: ProofSpecInput = SPEC_WIRE

function wireJob(id: string, over: Record<string, unknown> = {}) {
  return {
    jobId: id,
    client: 'Ministry of Imaginary Affairs',
    clientShort: 'MoIA',
    clientType: 'central-govt',
    jobTitle: `Campaign ${id}`,
    eventName: null,
    orderDate: '2024-03-12',
    place: 'New Delhi',
    amountInr: '23305000.00',
    amountBasis: 'excl-gst',
    services: [{ family: 'social-media-digital', evidence: 'line-item', whatWasDone: 'Ran the official handles', valueInr: '6000000' }],
    files: [{ sha256: 'a'.repeat(64), fileName: 'WO.pdf', part: 0, isPrimary: true, url: 'https://assets.example.com/wo.pdf' }],
    certificates: [],
    ...over,
  }
}

function wirePick(id: string, over: Record<string, unknown> = {}) {
  return {
    job: wireJob(id),
    service: { family: 'social-media-digital', label: 'Social media & digital', evidence: 'line-item', whatWasDone: 'Ran the official handles', valueInr: '6000000', page: 4 },
    score: 9.5,
    title: `Social media & digital for Campaign ${id}`,
    value: { amountInr: '6000000', basis: 'excl-gst', scope: 'service', text: 'Rs 60,00,000 (excl. GST)', compositeNote: null },
    meets: 'yes',
    reasons: ['Line item in the order'],
    warnings: [],
    order: { sha256: 'a'.repeat(64), fileName: 'WO.pdf', url: 'https://assets.example.com/wo.pdf#page=4', page: 4 },
    certificate: null,
    certificateInOrderFile: false,
    ...over,
  }
}

function wireCriterion(over: Record<string, unknown> = {}) {
  return {
    key: '0123456789abcdef',
    source: 'eligibility',
    text: 'Similar work: three works of Rs 3 Cr each in the last three financial years',
    pageClause: 'p. 12, cl. 4.2',
    spec: { ...SPEC, minValueInr: '30000000' },
    picks: [wirePick('J0000000001'), wirePick('J0000000002')],
    alternatives: [wirePick('J0000000003', { meets: 'unverified' })],
    shortfall: 1,
    notes: ['2 jobs meet every condition; the buyer asks for 3'],
    pinned: [],
    removed: [],
    edited: false,
    ...over,
  }
}

const criterion = (over: Record<string, unknown> = {}): PastWorkCriterion => {
  const c = normalizeCriterion(wireCriterion(over))
  if (!c) throw new Error('fixture did not normalize')
  return c
}

describe('labels', () => {
  it('names kinds of work, preferring the service label', () => {
    expect(familyLabel('social-media-digital')).toBe('Social media & digital')
    expect(familyLabel('pr', new Map([['pr', 'PR & media relations']]))).toBe('PR & media relations')
    expect(familyLabel('drone-shows')).toBe('Drone shows')
  })
  it('names client types', () => {
    expect(clientTypesLabel([])).toBe('Any client')
    expect(clientTypesLabel(['psu', 'state-govt', 'autonomous-body', 'central-govt'])).toBe('Govt / PSU clients')
    expect(clientTypesLabel(['psu', 'private'])).toBe('PSU / Private clients')
  })
  it('names certificates, evidence and the order link', () => {
    expect(certificateKindLabel('completion')).toBe('Completion certificate')
    expect(certificateKindLabel('performance-certificate')).toBe('Performance certificate')
    expect(certificateKindLabel(null)).toBe('Certificate')
    expect(evidenceLabel('line-item')).toBe('line item in the order')
    expect(evidenceLabel('named-in-scope')).toBe('named in the scope')
    expect(orderLinkLabel(4)).toBe('Open order at p. 4')
    expect(orderLinkLabel(null)).toBe('Open order')
  })
  it('shows the short client name and falls back to the date as written', () => {
    expect(clientName({ client: 'Ministry of Imaginary Affairs', clientShort: 'MoIA' })).toEqual({ short: 'MoIA', full: 'Ministry of Imaginary Affairs' })
    expect(clientName({ client: null, clientShort: null }).short).toBe('Client not named')
    expect(jobDateLabel({ orderDate: '2024-03-12', periodAsWritten: null })).toBe('12 Mar 2024')
    expect(jobDateLabel({ orderDate: null, periodAsWritten: 'Oct–Dec 2023' })).toBe('Oct–Dec 2023')
    expect(jobDateLabel({ orderDate: null, periodAsWritten: null })).toBeNull()
  })
  it('cites the work order number as bid forms do, without doubling a printed "No."', () => {
    expect(orderNoLabel({ orderNo: 'MoIA/2024/0420' })).toBe('WO No. MoIA/2024/0420')
    expect(orderNoLabel({ orderNo: 'No. 45/2023-24' })).toBe('WO No. 45/2023-24')
    expect(orderNoLabel({ orderNo: 'W.O. No.: 77' })).toBe('WO No. 77')
    expect(orderNoLabel({ orderNo: 'Work order no 12' })).toBe('WO No. 12')
    expect(orderNoLabel({ orderNo: 'NOIDA/88' })).toBe('WO No. NOIDA/88')
    expect(orderNoLabel({ orderNo: '  ' })).toBeNull()
    expect(orderNoLabel({ orderNo: null })).toBeNull()
  })
  it('labels a job that meets every condition "Meets"', () => {
    expect(MEETS_LABEL).toEqual({ yes: 'Meets', unverified: 'Not verified', no: 'Does not meet' })
  })
})

describe('where an embedded certificate sits', () => {
  const files = [
    { sha256: 'a'.repeat(64), fileName: 'WO.pdf', part: 0, isPrimary: true, ext: 'pdf', url: 'https://assets.example.com/wo.pdf' },
    { sha256: 'c'.repeat(64), fileName: 'CC scan.pdf', part: 0, isPrimary: false, ext: 'pdf', url: 'https://assets.example.com/cc.pdf#page=1' },
  ]
  const ccFile = { sha256: 'c'.repeat(64), fileName: 'CC scan.pdf', url: 'https://assets.example.com/cc.pdf#page=3', page: 3 }
  const orderFile = { sha256: 'a'.repeat(64), fileName: 'WO.pdf', url: 'https://assets.example.com/wo.pdf#page=2', page: 2 }
  const at = (embedded: Record<string, unknown> | null, over: Record<string, unknown> = {}) => {
    const p = normalizePick(wirePick('J1', { job: wireJob('J1', { files, embeddedCertificate: embedded }), ...over }))
    if (!p) throw new Error('fixture did not normalize')
    return p
  }

  it('reads the file the service names as holding the certificate', () => {
    expect(at(null, { embeddedCertificateFile: ccFile }).embeddedCertificateFile).toEqual(ccFile)
    expect(at(null).embeddedCertificateFile).toBeNull()
    expect(at(null, { embeddedCertificateFile: null }).embeddedCertificateFile).toBeNull()
    expect(at(null, { embeddedCertificateFile: { url: 'https://assets.example.com/x.pdf' } }).embeddedCertificateFile).toBeNull()
    expect(at(null, { embeddedCertificateFile: { ...ccFile, page: 0, url: '' } }).embeddedCertificateFile).toEqual({ ...ccFile, page: null, url: null })
  })
  it('links the other job file through the service, at its page', () => {
    const p = at({ kind: 'completion', in_file: 'CC scan.pdf', page: 3 }, { embeddedCertificateFile: ccFile })
    expect(embeddedProof(p)).toMatchObject({ otherFile: 'CC scan.pdf', file: ccFile, page: 3 })
    // The service's file name is the one shown, however the job record spells it.
    expect(embeddedProof(at({ kind: 'completion', in_file: 'cc scan.PDF ' }, { embeddedCertificateFile: ccFile }))?.otherFile).toBe('CC scan.pdf')
  })
  it('never finds a file by name itself: no file from the service, no link', () => {
    // The job holds a file of that very name, but the service names none.
    const p = at({ kind: 'completion', in_file: 'CC scan.pdf', page: 3 }, { embeddedCertificateFile: null })
    expect(embeddedProof(p)).toMatchObject({ otherFile: 'CC scan.pdf', file: null, page: 3 })
    expect(embeddedProof(at({ kind: 'completion', in_file: 'Not on file.pdf' }))).toMatchObject({ otherFile: 'Not on file.pdf', file: null })
  })
  it('keeps a certificate in the order file there, linked at its page when the service sends the file', () => {
    expect(embeddedProof(at({ kind: 'completion', page: 2 }, { certificateInOrderFile: true, embeddedCertificateFile: orderFile }))).toMatchObject({
      otherFile: null,
      file: orderFile,
      page: 2,
    })
    expect(embeddedProof(at({ kind: 'completion', page: 2 }, { certificateInOrderFile: true }))).toMatchObject({ otherFile: null, file: null, page: 2 })
  })
  it('shows none the service did not place', () => {
    expect(embeddedProof(at({ kind: 'completion', page: 2 }))).toBeNull()
    expect(embeddedProof(at(null, { certificateInOrderFile: true, embeddedCertificateFile: orderFile }))).toBeNull()
  })
})

describe('money for the filter', () => {
  it('groups digits the Indian way', () => {
    expect(fmtRupees(233_050_000)).toBe('Rs 23,30,50,000')
    expect(fmtRupees(6_000_000)).toBe('Rs 60,00,000')
  })
  it.each([
    ['3 Cr', 30_000_000],
    ['3.5 crore', 35_000_000],
    ['50 lakh', 5_000_000],
    ['50L', 5_000_000],
    ['Rs 5,00,00,000', 50_000_000],
    ['₹500000', 500_000],
    ['Rs. 2 crores', 20_000_000],
    ['750k', 750_000],
  ])('reads %s', (text, rupees) => {
    expect(parseInrInput(text)).toBe(rupees)
  })
  it.each(['', '   ', 'three crore', '0', '-5 lakh', '5 bananas', '1e7'])('rejects %j', (text) => {
    expect(parseInrInput(text)).toBeNull()
  })
})

describe('the filter as chips', () => {
  it('shows every part of the spec in a fixed order', () => {
    expect(specChips(SPEC).map((c) => c.label)).toEqual([
      'Social media & digital',
      'Min Rs 3,00,00,000 · this service',
      'Since 1 Apr 2023',
      'Govt / PSU clients',
      'Certificate needed',
    ])
  })
  it('says what is open when nothing narrows it', () => {
    const open: ProofSpec = { ...SPEC, families: [], minValueInr: null, valueScope: 'order', since: null, clientTypes: [], needsCertificate: false }
    expect(specChips(open).map((c) => c.label)).toEqual(['Any kind of work', 'No minimum value', 'Any date', 'Any client', 'No certificate needed'])
    expect(specChips({ ...SPEC, valueScope: 'order' })[1].label).toBe('Min Rs 3,00,00,000 · whole order')
  })
  it('edits a copy of the spec', () => {
    const more = addFamily(SPEC, 'pr')
    expect(more.families).toEqual(['social-media-digital', 'pr'])
    expect(addFamily(more, 'pr')).toBe(more)
    expect(removeFamily(more, 'social-media-digital').families).toEqual(['pr'])
    expect(setMinValue(SPEC, 12_345_678.4, 'order')).toMatchObject({ minValueInr: 12_345_678, valueScope: 'order' })
    expect(setMinValue(SPEC, null, 'service').minValueInr).toBeNull()
    expect(setMinValue(SPEC, -1, 'service').minValueInr).toBeNull()
    expect(setSince(SPEC, '2021-04-01').since).toBe('2021-04-01')
    expect(setSince(SPEC, 'last year').since).toBeNull()
    expect(setClientTypes(SPEC, ['private', 'psu', 'psu', 'zz-other']).clientTypes).toEqual(['psu', 'private', 'zz-other'])
    expect(setNeedsCertificate(SPEC, false).needsCertificate).toBe(false)
    expect(SPEC.families).toEqual(['social-media-digital'])
  })
  it('knows an edit that changes nothing', () => {
    expect(sameSpec(setSince(SPEC, '2023-04-01'), SPEC)).toBe(true)
    expect(sameSpec(setClientTypes(SPEC, ['psu', 'central-govt', 'state-govt', 'autonomous-body']), SPEC)).toBe(true)
    expect(sameSpec(setMinValue(SPEC, 30_000_000, 'order'), SPEC)).toBe(false)
  })
  it('starts a window on 1 April of the right financial year', () => {
    expect(fyStart(new Date(2026, 11, 6), 3)).toBe('2023-04-01')
    expect(fyStart(new Date(2026, 1, 10), 3)).toBe('2022-04-01')
    expect(fyStart(new Date(2026, 3, 1), 5)).toBe('2021-04-01')
  })
})

describe('the short forms a closed card and filter line show', () => {
  it('says the whole filter in one line, in the order of the chips', () => {
    expect(specSummary(SPEC)).toBe('Social media & digital · min ₹3 Cr (this service) · since 1 Apr 2023 · Govt / PSU clients · certificate needed')
    const open: ProofSpec = { ...SPEC, families: [], minValueInr: null, valueScope: 'order', since: null, clientTypes: [], needsCertificate: false }
    expect(specSummary(open)).toBe('any kind of work · any value · any date · any client · no certificate needed')
    expect(specSummary({ ...SPEC, families: ['social-media-digital', 'pr'], valueScope: 'order', clientTypes: ['psu'] }, (f) => f.toUpperCase())).toBe(
      'SOCIAL-MEDIA-DIGITAL, PR · min ₹3 Cr (whole order) · since 1 Apr 2023 · PSU clients · certificate needed',
    )
    expect(specSummary({ ...SPEC, since: null, until: '2025-03-31' })).toContain(' · up to 31 Mar 2025 · ')
  })
  it('files a job under the year of its order, else of its period', () => {
    expect(jobYear({ orderDate: '2023-12-11', periodStart: '2024-01-01', periodAsWritten: null })).toBe('2023')
    expect(jobYear({ orderDate: null, periodStart: '2024-01-01', periodAsWritten: null })).toBe('2024')
    expect(jobYear({ orderDate: null, periodStart: null, periodAsWritten: '04.12.2021 to 03.12.2023' })).toBe('2021')
    expect(jobYear({ orderDate: null, periodStart: null, periodAsWritten: 'two years' })).toBeNull()
    expect(jobYear({ orderDate: 'last winter', periodStart: null, periodAsWritten: null })).toBeNull()
  })
  it('shortens a value to the house format, and keeps the service text when it sends no amount', () => {
    expect(shortValue({ amountInr: 720_000, text: 'Rs 7,20,000 (excl. GST)' })).toBe('₹7.2 L')
    expect(shortValue({ amountInr: 47_790_000, text: 'Rs 4,77,90,000 (incl. GST)' })).toBe('₹4.78 Cr')
    expect(shortValue({ amountInr: 85_000, text: 'Rs 85,000' })).toBe('₹85,000')
    expect(shortValue({ amountInr: null, text: 'Rs 9 lakh (approx.)' })).toBe('Rs 9 lakh (approx.)')
    // No value to print: nothing, whatever number came with it.
    expect(shortValue({ amountInr: 5_000_000, text: '' })).toBe('')
    expect(shortValue({ amountInr: null, text: '' })).toBe('')
  })
})

describe('choice bodies', () => {
  it('pins and removes, keeping an unedited filter as the tender gave it', () => {
    const c = criterion({ pinned: ['J1'], removed: ['J9'] })
    expect(pinBody(c, 'J9')).toEqual({ pinned: ['J1', 'J9'], removed: [], spec: null })
    expect(removeBody(c, 'J1')).toEqual({ pinned: [], removed: ['J9', 'J1'], spec: null })
    expect(restoreBody(c)).toEqual({ pinned: ['J1'], removed: [], spec: null })
  })
  it('sends an edited filter back whole so a pin does not drop it', () => {
    const c = criterion({ edited: true })
    const body = pinBody(c, 'J3')
    expect(body.spec).toEqual(WIRE)
    expect(body.spec).not.toBe(c.spec)
  })
  it('never sends the label in a spec, whichever body carries it', () => {
    const c = criterion({ edited: true, pinned: ['J1'], removed: ['J9'], spec: { ...SPEC, label: 'x'.repeat(5000), minValueInr: '30000000' } })
    expect(c.spec.label).toHaveLength(5000)
    const bodies = [pinBody(c, 'J3'), removeBody(c, 'J1'), swapBody(c, 'J1', 'J3'), restoreBody(c), specBody(c, addFamily(c.spec, 'pr'))]
    for (const b of bodies) {
      expect(b.spec).not.toBeNull()
      expect(b.spec).not.toHaveProperty('label')
      expect(JSON.stringify(b)).not.toContain('xxxxx')
    }
    expect(specToWire(SPEC)).toEqual(WIRE)
  })
  it('adds by appending a pin: the jobs already pinned stay, in order', () => {
    const c = criterion({ pinned: ['J1', 'J2'] })
    expect(pinBody(c, 'J3')).toEqual({ pinned: ['J1', 'J2', 'J3'], removed: [], spec: null })
    expect(pinBody(c, 'J1').pinned).toEqual(['J2', 'J1'])
  })
  it('says truthfully what Add does: a qualifying job replaces the lowest automatic pick, any other is added on top', () => {
    expect(addHint('yes', 2)).toBe('Add it in place of the lowest automatic pick')
    expect(addHint('unverified', 2)).toBe('Add it on top of the picks')
    expect(addHint('no', 2)).toBe('Add it on top of the picks')
    // Every pick was added by the reviewer: nothing automatic to replace.
    expect(addHint('yes', 0)).toBe('Add it on top of the picks')
  })
  it('swaps one named pick in one body: removes it and pins the other, leaving the rest', () => {
    const c = criterion({ pinned: ['J1', 'J2'] })
    expect(swapBody(c, 'J1', 'J3')).toEqual({ pinned: ['J3', 'J2'], removed: ['J1'], spec: null })
    expect(swapBody(criterion({ removed: ['J3'] }), 'J5', 'J3')).toEqual({ pinned: ['J3'], removed: ['J5'], spec: null })
    // An automatic pick swapped out: the pins stay, the new job is appended.
    expect(swapBody(criterion({ pinned: ['J2'], edited: true }), 'J0000000001', 'J4')).toEqual({ pinned: ['J2', 'J4'], removed: ['J0000000001'], spec: WIRE })
  })
  it('saves and resets the filter', () => {
    const c = criterion({ pinned: ['J1'], edited: true })
    expect(specBody(c, addFamily(c.spec, 'pr'))).toEqual({ pinned: ['J1'], removed: [], spec: { ...WIRE, families: ['social-media-digital', 'pr'] } })
    expect(resetSpecBody(c)).toEqual({ pinned: ['J1'], removed: [], spec: null })
  })
})

describe('a minimum with no kind of work', () => {
  it('applies to the whole order once the last kind-of-work chip is removed', () => {
    const two = addFamily(SPEC, 'pr')
    expect(removeFamily(two, 'pr')).toMatchObject({ families: ['social-media-digital'], valueScope: 'service' })
    const none = removeFamily(SPEC, 'social-media-digital')
    expect(none).toMatchObject({ families: [], valueScope: 'order', minValueInr: 30_000_000 })
    expect(minValueLabel(none)).toBe('Min Rs 3,00,00,000 · whole order')
  })
  it('cannot be set to "this service"', () => {
    expect(setMinValue({ ...SPEC, families: [] }, 5_000_000, 'service').valueScope).toBe('order')
    expect(setMinValue(SPEC, 5_000_000, 'service').valueScope).toBe('service')
  })
  it('reads a "service" scope with no families as the whole order', () => {
    expect(normalizeSpec({ families: [], valueScope: 'service', minValueInr: 5_000_000 }).valueScope).toBe('order')
    expect(normalizeSpec({ families: ['pr'], valueScope: 'service' }).valueScope).toBe('service')
  })
  it('keeps typed minimums within what the service accepts', () => {
    expect(minValueInRange(10_000)).toBe(true)
    expect(minValueInRange(1e12)).toBe(true)
    expect(minValueInRange(9_999)).toBe(false)
    expect(minValueInRange(70)).toBe(false)
    expect(minValueInRange(1e12 + 1)).toBe(false)
  })
})

describe('counts and warnings', () => {
  it('counts jobs that meet every condition against what the buyer asks for', () => {
    expect(neededLine({ needed: 3, shortfall: 1 })).toEqual({ met: 2, needed: 3, short: 1, failed: false, label: '2 of 3 needed' })
    expect(neededLine({ needed: 1, shortfall: 0 })).toMatchObject({ label: '1 of 1 needed', short: 0 })
    expect(neededLine({ needed: 3, shortfall: 5 })).toMatchObject({ label: '0 of 3 needed', short: 3 })
  })
  it('reads the number needed from the service rather than working it out', () => {
    // The spec asks for 3, the service says 2: the service wins.
    const c = criterion({ needed: 2, shortfall: 1 })
    expect(c.needed).toBe(2)
    expect(neededLine(c).label).toBe('1 of 2 needed')
    // A requirement the service could not work out needs 0: never shown as "1 of 1 needed".
    const failed = criterion({ needed: 0, shortfall: 0, picks: [], alternatives: [], notes: ['Past work could not be worked out for this requirement; reload to try again.'] })
    expect(failed.needed).toBe(0)
    expect(neededLine(failed)).toMatchObject({ failed: true, label: 'Not worked out' })
  })
  it('works the number needed out only when the service does not send it', () => {
    expect(criterion().needed).toBe(3)
    expect(criterion({ spec: { ...SPEC, count: null } }).needed).toBe(1)
    expect(criterion({ needed: 'three' }).needed).toBe(3)
    expect(criterion({ needed: -1 }).needed).toBe(3)
    // Context needs nothing, whatever arrives.
    expect(criterion({ isRequirement: false, needed: 4 }).needed).toBe(0)
  })
  it('sums a block up in one line', () => {
    expect(blockSummary({ needed: 3, shortfall: 1 })).toBe('2 of 3 needed · 1 short')
    expect(blockSummary({ needed: 3, shortfall: 0 })).toBe('3 of 3 needed')
    expect(blockSummary({ needed: 3, shortfall: 3 })).toBe('0 of 3 needed · 3 short')
    expect(blockSummary({ needed: 2, shortfall: 9 })).toBe('0 of 2 needed · 2 short')
    expect(blockSummary({ needed: 0, shortfall: 0 })).toBe('Not worked out')
  })
  it('sums up the panel', () => {
    expect(pastWorkSummary([{ shortfall: 1 }, { shortfall: 0 }])).toBe('2 requirements · 1 short of proof')
    expect(pastWorkSummary([{ shortfall: 0 }])).toBe('1 requirement · all covered')
    expect(pastWorkSummary([])).toBe('no experience requirement found')
  })
  it('never calls a requirement the service could not work out covered', () => {
    expect(pastWorkSummary([{ shortfall: 0, needed: 0 }])).toBe('1 requirement · 1 not worked out')
    expect(pastWorkSummary([{ shortfall: 1, needed: 3 }, { shortfall: 0, needed: 0 }, { shortfall: 0, needed: 1 }])).toBe(
      '3 requirements · 1 short of proof · 1 not worked out',
    )
    expect(pastWorkSummary([{ shortfall: 0, needed: 2 }])).toBe('1 requirement · all covered')
  })
  it('counts requirements only, never context', () => {
    expect(pastWorkSummary([{ shortfall: 1, isRequirement: true }, { shortfall: 0, isRequirement: false }, { shortfall: 0, isRequirement: false }])).toBe(
      '1 requirement · 1 short of proof',
    )
    expect(pastWorkSummary([{ shortfall: 0, isRequirement: false }])).toBe('no experience requirement found')
    type Entry = { key: string; isRequirement?: boolean }
    const a: Entry = { key: 'a', isRequirement: true }
    const b: Entry = { key: 'b', isRequirement: false }
    const c: Entry = { key: 'c' }
    expect(splitCriteria([a, b, c])).toEqual({ requirements: [a, c], context: [b] })
  })
  it('reads a value cleanly, with the composite note only when there is one', () => {
    expect(valueCaption({ scope: 'service', compositeNote: null })).toBe('value of this service')
    expect(valueCaption({ scope: 'order', compositeNote: null })).toBe('order value')
    expect(valueCaption({ scope: 'service', compositeNote: '   ' })).toBe('value of this service')
    expect(valueCaption({ scope: 'service', compositeNote: 'part of a composite work order of total value Rs 2,33,05,000 (excl. GST)' })).toBe(
      'value of this service, part of a composite work order of total value Rs 2,33,05,000 (excl. GST)',
    )
  })
  it('puts certificate warnings on the certificate line', () => {
    expect(
      splitWarnings(['No client certificate on file', 'Value basis (GST) not stated', 'The certificate does not name this service']),
    ).toEqual({
      certificate: ['No client certificate on file', 'The certificate does not name this service'],
      other: ['Value basis (GST) not stated'],
    })
  })
})

describe('open and closed requirement blocks', () => {
  const short = { key: 'a', needed: 3, shortfall: 1 }
  const covered = { key: 'b', needed: 3, shortfall: 0 }
  const failed = { key: 'c', needed: 0, shortfall: 0 }

  it('opens every block when there are four requirements or fewer', () => {
    expect(OPEN_ALL_UP_TO).toBe(4)
    for (const n of [1, 4]) {
      expect(blockOpenByDefault(short, n)).toBe(true)
      expect(blockOpenByDefault(covered, n)).toBe(true)
    }
  })
  it('with more, opens only the blocks short of proof (or not worked out)', () => {
    expect(blockOpenByDefault(short, 5)).toBe(true)
    expect(blockOpenByDefault(failed, 5)).toBe(true)
    expect(blockOpenByDefault(covered, 5)).toBe(false)
    expect(blockOpenByDefault(covered, 10)).toBe(false)
  })
  it("follows the reviewer's choice for a block over its default", () => {
    expect(isBlockOpen(NO_BLOCK_CHOICES, {}, covered, 10)).toBe(false)
    expect(isBlockOpen({ b: true }, {}, covered, 10)).toBe(true)
    expect(isBlockOpen({ a: false }, {}, short, 10)).toBe(false)
    expect(isBlockOpen({ a: false }, {}, covered, 10)).toBe(false)
    expect(isBlockOpen({ a: false }, {}, covered, 2)).toBe(true)
    // A default fixed earlier wins over the default now; a choice wins over both.
    expect(isBlockOpen({}, { b: true }, covered, 10)).toBe(true)
    expect(isBlockOpen({ b: false }, { b: true }, covered, 10)).toBe(false)
  })
  it('fixes each default when the block is first listed, so a save or reload never opens or closes it', () => {
    const reqs = Array.from({ length: 6 }, (_, i) => criterion({ key: String(i).padStart(16, '0'), shortfall: i === 1 ? 1 : 0 }))
    const ctx = criterion({ key: 'c'.repeat(16), isRequirement: false })
    const loaded = pastWorkReducer(INITIAL_PAST_WORK, { type: 'loaded', key: 'a', criteria: [...reqs, ctx] })
    expect(loaded.defaultOpen).toEqual({
      '0000000000000000': false,
      '0000000000000001': true,
      '0000000000000002': false,
      '0000000000000003': false,
      '0000000000000004': false,
      '0000000000000005': false,
    })
    // The short block gets its proof: still open by the default it was first shown with.
    const answer = criterion({ key: '0000000000000001', shortfall: 0 })
    const saved = pastWorkReducer(loaded, { type: 'saved', key: answer.key, criterion: answer })
    expect(saved.defaultOpen['0000000000000001']).toBe(true)
    expect(isBlockOpen(NO_BLOCK_CHOICES, saved.defaultOpen, answer, 6)).toBe(true)
    // A reload that finds a new shortfall elsewhere keeps the defaults already fixed.
    const again = pastWorkReducer(saved, { type: 'loaded', key: 'b', criteria: reqs.map((c) => ({ ...c, shortfall: 1 })) })
    expect(again.defaultOpen['0000000000000003']).toBe(false)
  })
  it('remembers choices per tender and criterion key while the page is open', () => {
    const memory = createBlockMemory()
    const heard = vi.fn()
    const stop = memory.subscribe(heard)
    expect(memory.choices('estic')).toBe(NO_BLOCK_CHOICES)
    memory.set('estic', { a: false })
    memory.set('estic', { b: true })
    memory.set('psb', { a: true })
    expect(memory.choices('estic')).toEqual({ a: false, b: true })
    expect(memory.choices('psb')).toEqual({ a: true })
    expect(heard).toHaveBeenCalledTimes(3)
    // The same object until something changes (useSyncExternalStore needs that).
    expect(memory.choices('estic')).toBe(memory.choices('estic'))
    // A block opened again later keeps its latest choice; the others keep theirs.
    memory.set('estic', { a: true })
    expect(memory.choices('estic')).toEqual({ a: true, b: true })
    stop()
    memory.set('estic', { c: true })
    expect(heard).toHaveBeenCalledTimes(4)
  })
})

describe('failures', () => {
  it('reads a status off an API error', () => {
    const e = Object.assign(new Error('past work not loaded'), { status: 503 })
    expect(failureOf(e)).toEqual({ status: 503, message: 'past work not loaded' })
    expect(failureOf(new Error('boom'))).toEqual({ status: 0, message: 'boom' })
  })
  it('turns an archive that is off, unloaded or missing into a quiet notice', () => {
    expect(pastWorkOutage(503, 'past work not loaded')?.kind).toBe('not-loaded')
    expect(pastWorkOutage(503, 'archive not configured')?.kind).toBe('not-configured')
    expect(pastWorkOutage(503, 'archive unreachable (is the VPN connected?)')?.kind).toBe('unreachable')
    expect(pastWorkOutage(503, 'archive guard table missing')?.kind).toBe('guard')
    expect(pastWorkOutage(404, 'Not Found')?.kind).toBe('unsupported')
    expect(pastWorkOutage(404, 'Not Found', { missingRoute: false })).toBeNull()
  })
  it('leaves busy, slow and other failures to the inline error', () => {
    expect(pastWorkOutage(503, 'archive busy, retry shortly')).toBeNull()
    expect(pastWorkOutage(504, 'archive query timed out')).toBeNull()
    expect(pastWorkOutage(500, 'archive query failed')).toBeNull()
  })
  it('words each inline error', () => {
    expect(describeFailure({ status: 504, message: 'archive query timed out' }, 'load').title).toBe('The archive took too long to answer')
    expect(describeFailure({ status: 503, message: 'archive busy, retry shortly' }, 'save').title).toBe('The archive is busy')
    expect(describeFailure({ status: 503, message: 'past work not loaded' }, 'save').title).toBe('Past work is not loaded yet')
    expect(describeFailure({ status: 503, message: 'archive busy, retry shortly' }, 'load').transient).toBe(true)
    expect(describeFailure({ status: 503, message: 'past work not loaded' }, 'save').transient).toBe(false)
    expect(describeFailure({ status: 500, message: 'archive query failed' }, 'load')).toEqual({
      title: 'Past work did not load',
      body: 'archive query failed',
      transient: false,
    })
    expect(describeFailure({ status: 422, message: '' }, 'save')).toEqual({ title: 'That change was not saved', body: 'HIVE gave no reason.', transient: false })
  })
  it('says a failed save saved nothing (the service guarantees it for every answer with a status)', () => {
    expect(describeFailure({ status: 503, message: 'archive busy, retry shortly' }, 'save').body).toMatch(/^Nothing was saved\. /)
    expect(describeFailure({ status: 504, message: 'archive query timed out' }, 'save').body).toMatch(/^Nothing was saved\. /)
    expect(describeFailure({ status: 503, message: 'past work not loaded' }, 'save').body).toMatch(/^Nothing was saved\. /)
    expect(describeFailure({ status: 504, message: 'archive query timed out' }, 'load').body).not.toContain('Nothing was saved')
  })
  it('says so when a save got no readable answer, and offers to reload what is saved', () => {
    const lost = { status: 0, message: 'Could not reach the HIVE service at http://localhost:8000' }
    expect(saveOutcomeUnknown(lost)).toBe(true)
    expect(saveOutcomeUnknown({ status: 503, message: 'archive busy, retry shortly' })).toBe(false)
    const text = describeFailure(lost, 'save')
    expect(text.title).toBe('This page cannot tell whether that change was saved')
    expect(text.body).toContain('Reload shows what is saved')
    // what HIVE said ends as a sentence, so the advice after it does not run on
    expect(text.body).toBe('Could not reach the HIVE service at http://localhost:8000. Retry sends it again; Reload shows what is saved.')
    expect(describeFailure({ status: 0, message: 'The connection dropped.' }, 'save').body).toBe(
      'The connection dropped. Retry sends it again; Reload shows what is saved.',
    )
    expect(describeFailure({ status: 0, message: '  ' }, 'save').body).toBe('HIVE gave no answer. Retry sends it again; Reload shows what is saved.')
    expect(describeFailure(lost, 'load').title).toBe('Past work did not load')
  })
})

describe('reading the service', () => {
  it('reads a listing, decimals as numbers and money text untouched', () => {
    const { criteria } = normalizePastWork({ criteria: [wireCriterion()] })
    expect(criteria).toHaveLength(1)
    const c = criteria[0]
    expect(c.spec.minValueInr).toBe(30_000_000)
    expect(c.picks.map((p) => p.job.jobId)).toEqual(['J0000000001', 'J0000000002'])
    expect(c.picks[0].job.amountInr).toBe(23_305_000)
    expect(c.picks[0].value).toEqual({ amountInr: 6_000_000, basis: 'excl-gst', scope: 'service', text: 'Rs 60,00,000 (excl. GST)', compositeNote: null })
    expect(c.alternatives[0].meets).toBe('unverified')
    expect(c.considered).toBeNull()
  })
  it('drops malformed criteria, repeated keys and picks without a job', () => {
    const { criteria } = normalizePastWork({
      criteria: [
        wireCriterion(),
        wireCriterion(),
        { text: 'no key' },
        null,
        wireCriterion({ key: 'fedcba9876543210', picks: [{ title: 'no job' }, wirePick('J7')], alternatives: [wirePick('J7'), wirePick('J8')] }),
      ],
    })
    expect(criteria.map((c) => c.key)).toEqual(['0123456789abcdef', 'fedcba9876543210'])
    expect(criteria[1].picks.map((p) => p.job.jobId)).toEqual(['J7'])
    expect(criteria[1].alternatives.map((p) => p.job.jobId)).toEqual(['J8'])
    expect(normalizePastWork(null)).toEqual({ criteria: [] })
    expect(normalizePastWork({ criteria: 'nope' })).toEqual({ criteria: [] })
  })
  it('fills safe defaults for a thin pick', () => {
    const p = normalizePick({ job: { jobId: 'J1', jobTitle: 'Expo stall' }, meets: 'maybe', value: { text: '', scope: 'order' } })
    expect(p).toMatchObject({ title: 'Expo stall', meets: 'unverified', service: null, order: null, certificate: null, embeddedCertificateFile: null, warnings: [] })
    expect(p?.value).toEqual({ amountInr: null, basis: 'unknown', scope: 'none', text: '', compositeNote: null })
  })
  it('reads an embedded certificate in either key style', () => {
    const p = normalizePick(
      wirePick('J1', {
        job: wireJob('J1', { embeddedCertificate: { kind: 'completion', issued_by: 'Directorate of Make-Believe', date: '2024-05-02', names_families: ['social-media-digital'], page: 2 } }),
        certificateInOrderFile: true,
      }),
    )
    expect(p?.job.embeddedCertificate).toEqual({
      kind: 'completion',
      issuedBy: 'Directorate of Make-Believe',
      date: '2024-05-02',
      namesFamilies: ['social-media-digital'],
      page: 2,
      inFile: null,
    })
    const camel = normalizeJob(wireJob('J2', { embeddedCertificate: { kind: 'completion', inFile: 'CC scan.pdf', page: 3 } }))
    expect(camel?.embeddedCertificate).toMatchObject({ inFile: 'CC scan.pdf', page: 3 })
    const snake = normalizeJob(wireJob('J3', { embeddedCertificate: { kind: 'completion', in_file: 'CC scan.pdf' } }))
    expect(snake?.embeddedCertificate?.inFile).toBe('CC scan.pdf')
  })
  it('reads a job certificate date from certDate, and a pick certificate issuer', () => {
    const job = normalizeJob(
      wireJob('J1', { certificates: [{ sha256: 'c'.repeat(64), fileName: 'CC.pdf', kind: 'completion', selfIssued: false, certDate: '2025-05-02', match: 'strong' }] }),
    )
    expect(job?.certificates[0].certDate).toBe('2025-05-02')
    const p = normalizePick(
      wirePick('J1', {
        certificate: { sha256: 'c'.repeat(64), fileName: 'CC.pdf', url: null, kind: 'completion', date: '2025-05-02', match: 'strong', namesService: true, issuedBy: 'MoIA' },
      }),
    )
    expect(p?.certificate).toMatchObject({ date: '2025-05-02', issuedBy: 'MoIA' })
    expect(normalizePick(wirePick('J2', { certificate: { sha256: 'c'.repeat(64), fileName: 'Own.pdf', issuedBy: null } }))?.certificate?.issuedBy).toBeNull()
  })
  it('reads considered and the requirement flag; context carries no picks or shortfall', () => {
    const req = criterion({ considered: 42, isRequirement: true })
    expect(req).toMatchObject({ considered: 42, isRequirement: true })
    expect(req.picks).toHaveLength(2)
    const old = criterion()
    expect(old.isRequirement).toBe(true)
    // Even if a context entry arrived with picks, it is listed as text only.
    const ctx = criterion({ isRequirement: false, considered: 0, shortfall: 2 })
    expect(ctx).toMatchObject({ isRequirement: false, considered: 0, needed: 0, shortfall: 0, picks: [], alternatives: [] })
    expect(criterion({ considered: -3 }).considered).toBeNull()
  })
  it('reads facets with client types as strings or objects', () => {
    const f = normalizeJobFacets({
      available: true,
      total: 40,
      families: [{ id: 'pr', label: 'Public relations', jobs: 12 }, { label: 'no id' }],
      clientTypes: ['psu', { id: 'private', label: 'Private', jobs: 9 }, 7],
      firstYear: 2015,
      lastYear: 2026,
    })
    expect(f.families).toEqual([{ id: 'pr', label: 'Public relations', jobs: 12 }])
    expect(f.clientTypes).toEqual([
      { id: 'psu', label: 'PSU', jobs: null },
      { id: 'private', label: 'Private', jobs: 9 },
    ])
    expect(normalizeJobFacets(undefined)).toMatchObject({ available: false, total: 0, families: [], clientTypes: [] })
  })
})

describe('panel state', () => {
  const run = (actions: PastWorkAction[], from: PastWorkState = INITIAL_PAST_WORK) => actions.reduce(pastWorkReducer, from)
  const body: PastWorkChoiceInput = { pinned: ['J0000000003'], removed: [], spec: null }

  it('lands a load and keeps the criteria when a later load fails', () => {
    const loaded = run([{ type: 'loaded', key: 'a', criteria: [criterion()] }])
    expect(loaded).toMatchObject({ answeredKey: 'a', loadError: null })
    const failed = run([{ type: 'load-failed', key: 'b', failure: { status: 504, message: 'archive query timed out' } }], loaded)
    expect(failed.answeredKey).toBe('b')
    expect(failed.criteria).toHaveLength(1)
    expect(failed.loadError?.status).toBe(504)
  })
  it('replaces a saved criterion in place with the answer', () => {
    const other = criterion({ key: 'fedcba9876543210' })
    const answer = criterion({ pinned: ['J0000000003'], shortfall: 0 })
    const s = run([
      { type: 'loaded', key: 'a', criteria: [criterion(), other] },
      { type: 'save', key: '0123456789abcdef', body },
    ])
    expect(s.saving['0123456789abcdef']).toEqual(body)
    const done = run([{ type: 'saved', key: '0123456789abcdef', criterion: answer }], s)
    expect(done.criteria?.map((c) => c.key)).toEqual(['0123456789abcdef', 'fedcba9876543210'])
    expect(done.criteria?.[0]).toBe(answer)
    expect(done.criteria?.[1]).toBe(other)
    expect(done.saving).toEqual({})
    expect(done.saved).toEqual({ '0123456789abcdef': true })
  })
  it('keeps a failed save for Retry until dismissed or saved', () => {
    const failure = { status: 503, message: 'archive busy, retry shortly' }
    const s = run([
      { type: 'loaded', key: 'a', criteria: [criterion()] },
      { type: 'save', key: '0123456789abcdef', body },
      { type: 'save-failed', key: '0123456789abcdef', failure, body },
    ])
    expect(s.saving).toEqual({})
    expect(s.saveErrors['0123456789abcdef']).toEqual({ failure, body })
    expect(run([{ type: 'save', key: '0123456789abcdef', body }], s).saveErrors).toEqual({})
    expect(run([{ type: 'dismiss', key: '0123456789abcdef' }], s).saveErrors).toEqual({})
  })
  it('keeps the old block after a failed save, and takes the next answer whole', () => {
    const before = criterion()
    const failure = { status: 504, message: 'archive query timed out' }
    const s = run([
      { type: 'loaded', key: 'a', criteria: [before] },
      { type: 'save', key: '0123456789abcdef', body },
      { type: 'save-failed', key: '0123456789abcdef', failure, body },
    ])
    expect(s.criteria?.[0]).toBe(before)
    const answer = criterion({ pinned: ['J0000000004'], picks: [wirePick('J0000000004'), wirePick('J0000000001'), wirePick('J0000000002')], shortfall: 0 })
    const next = run([{ type: 'save', key: '0123456789abcdef', body: pinBody(before, 'J0000000004') }, { type: 'saved', key: '0123456789abcdef', criterion: answer }], s)
    expect(next.criteria?.[0]).toBe(answer)
    expect(next.saveErrors).toEqual({})
  })
  it('reloads on dismiss only when a save got no readable answer', () => {
    const key = '0123456789abcdef'
    const lost = run([{ type: 'save-failed', key, failure: { status: 0, message: 'Could not reach the HIVE service' }, body }])
    expect(reloadOnDismiss(lost, key)).toBe(true)
    const busy = run([{ type: 'save-failed', key, failure: { status: 503, message: 'archive busy, retry shortly' }, body }])
    expect(reloadOnDismiss(busy, key)).toBe(false)
    expect(reloadOnDismiss(INITIAL_PAST_WORK, key)).toBe(false)
  })
})

describe('commitChoice', () => {
  const body: PastWorkChoiceInput = { pinned: ['J0000000003'], removed: [], spec: null }

  it('saves, then hands the recomputed criterion to the state', async () => {
    const dispatch = vi.fn()
    const save = vi.fn().mockResolvedValue(wireCriterion({ pinned: ['J0000000003'] }))
    await expect(commitChoice(save, '0123456789abcdef', body, dispatch)).resolves.toBe(true)
    expect(save).toHaveBeenCalledWith(body)
    expect(dispatch.mock.calls.map(([a]) => a.type)).toEqual(['save', 'saved'])
    expect(dispatch.mock.calls[1][0].criterion.pinned).toEqual(['J0000000003'])
  })
  it('records a failed or unreadable answer with the body for Retry', async () => {
    const dispatch = vi.fn()
    const busy = Object.assign(new Error('archive busy, retry shortly'), { status: 503 })
    await expect(commitChoice(() => Promise.reject(busy), 'k', body, dispatch)).resolves.toBe(false)
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'save-failed', key: 'k', failure: { status: 503, message: 'archive busy, retry shortly' }, body })
    await commitChoice(() => Promise.resolve({ nope: true }), 'k', body, dispatch)
    expect(dispatch.mock.lastCall?.[0]).toMatchObject({ type: 'save-failed', failure: { status: 0 } })
  })
})
