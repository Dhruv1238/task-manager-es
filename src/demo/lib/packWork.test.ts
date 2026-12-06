import { describe, expect, it } from 'vitest'
import type { PastWorkCriterion } from '../api/types'
import { bidDate, createPastWorkPicks, NO_PACK_WORK, packWorkFromCriteria, packWorkSignature } from './packWork'
import { normalizeCriterion } from './pastWork'

// Which picked jobs go into the bid pack. Every client, order and amount is made up.

/** A stored job file (the order file unless said otherwise). */
const wireFile = (sha: string, over: Record<string, unknown> = {}) => ({
  sha256: sha,
  fileName: 'WO.pdf',
  part: 1,
  pages: null,
  docKind: 'work-order',
  isPrimary: true,
  ext: 'pdf',
  url: `https://assets.example.com/${sha.slice(0, 4)}.pdf`,
  ...over,
})

function wirePick(id: string, over: Record<string, unknown> = {}, job: Record<string, unknown> = {}) {
  return {
    job: {
      jobId: id,
      client: 'Ministry of Imaginary Affairs',
      clientShort: 'MoIA',
      clientType: 'central-govt',
      jobTitle: `Campaign ${id}`,
      orderNo: `WO/${id}/2024`,
      orderDate: '2024-03-12',
      docKind: 'work-order',
      services: [],
      files: [wireFile('a'.repeat(64))],
      certificates: [],
      ...job,
    },
    service: null,
    score: 9,
    title: `Social media for Campaign ${id}`,
    value: { amountInr: '6000000', basis: 'excl-gst', scope: 'service', text: 'Rs 60,00,000 (excl. GST)', compositeNote: null },
    meets: 'yes',
    reasons: ['Line item in the order'],
    warnings: ['An internal warning that must never print'],
    order: { sha256: 'a'.repeat(64), fileName: `WO ${id}.pdf`, url: `https://assets.example.com/${id}.pdf#page=2`, page: 2 },
    certificate: null,
    certificateInOrderFile: false,
    ...over,
  }
}

function criterion(key: string, picks: unknown[], over: Record<string, unknown> = {}): PastWorkCriterion {
  const c = normalizeCriterion({
    key,
    source: 'eligibility',
    text: `  Similar   work\n requirement ${key}  `,
    pageClause: 'p. 12, cl. 4.2',
    spec: { label: 'x', families: [], minValueInr: null, valueScope: 'order', since: null, clientTypes: [], count: 1, needsCertificate: false, keywords: [] },
    picks,
    alternatives: [],
    shortfall: 0,
    notes: ['A note for the reviewer'],
    pinned: [],
    removed: [],
    edited: false,
    ...over,
  })
  if (!c) throw new Error('fixture did not normalize')
  return c
}

describe('packWorkFromCriteria', () => {
  it('makes one group per requirement with picks, each job once in order of first appearance', () => {
    const sel = packWorkFromCriteria([
      criterion('aaaaaaaaaaaaaaaa', [wirePick('J1'), wirePick('J2')]),
      criterion('bbbbbbbbbbbbbbbb', [wirePick('J2'), wirePick('J3')]),
    ])
    expect(sel.jobs.map((j) => j.jobId)).toEqual(['J1', 'J2', 'J3'])
    expect(sel.groups).toEqual([
      { requirement: 'Similar work requirement aaaaaaaaaaaaaaaa', clause: 'p. 12, cl. 4.2', jobIds: ['J1', 'J2'] },
      { requirement: 'Similar work requirement bbbbbbbbbbbbbbbb', clause: 'p. 12, cl. 4.2', jobIds: ['J2', 'J3'] },
    ])
    expect(sel.leftOut).toEqual([])
  })

  it('prints only fit-to-print lines: client, title, order number and date, value, certificate', () => {
    const [job] = packWorkFromCriteria([
      criterion('aaaaaaaaaaaaaaaa', [
        wirePick('J1', {
          value: { amountInr: '6000000', basis: 'excl-gst', scope: 'service', text: 'Rs 60,00,000 (excl. GST)', compositeNote: 'part of a composite work order of total value Rs 2,33,05,000 (excl. GST)' },
          certificate: { sha256: 'b'.repeat(64), fileName: 'CC.pdf', url: 'https://assets.example.com/cc.pdf', kind: 'completion', date: '2024-10-21', match: 'strong', namesService: true },
        }),
      ]),
    ]).jobs
    expect(job).toEqual({
      jobId: 'J1',
      client: 'Ministry of Imaginary Affairs',
      title: 'Social media for Campaign J1',
      orderRef: 'WO No. WO/J1/2024 dated 12.03.2024',
      value: 'Rs 60,00,000 (excl. GST)',
      valueNote: 'part of a composite work order of total value Rs 2,33,05,000 (excl. GST)',
      certificate: 'Completion certificate dated 21.10.2024',
    })
    expect(JSON.stringify(job)).not.toMatch(/internal warning|Line item|note for the reviewer/)
  })

  it('names a certificate printed in an enclosed page of the order file, and none when the certificate file is not stored', () => {
    const embedded = { kind: 'satisfactory', issuedBy: 'MoIA', date: '2024-05-02', namesFamilies: [], page: 4, inFile: null }
    const holder = { sha256: 'a'.repeat(64), fileName: 'WO.pdf', url: 'https://assets.example.com/aaaa.pdf#page=4', page: 4 }
    const sel = packWorkFromCriteria([
      criterion('aaaaaaaaaaaaaaaa', [
        wirePick('J1', { certificateInOrderFile: true, embeddedCertificateFile: holder }, { embeddedCertificate: embedded }),
        wirePick('J2', { certificate: { sha256: 'c'.repeat(64), fileName: 'CC.pdf', url: null, kind: 'completion', date: null, match: 'strong', namesService: false } }),
        // the order file holds several orders: only pages 1-2 are this job's, so the certificate on p. 4 is not enclosed
        wirePick('J3', { embeddedCertificateFile: holder }, { embeddedCertificate: embedded, files: [wireFile('a'.repeat(64), { pages: '1-2' })] }),
        // the service only knows where the certificate is from the file it names
        wirePick('J4', { certificateInOrderFile: true }, { embeddedCertificate: embedded }),
      ]),
    ])
    expect(sel.jobs.map((j) => j.certificate)).toEqual(['Satisfactory completion certificate dated 02.05.2024', '', '', ''])
  })

  it('never names a self-issued certificate, which the file does not enclose', () => {
    const cert = { sha256: 'c'.repeat(64), fileName: 'Self.pdf', url: 'https://assets.example.com/self.pdf', kind: 'completion', date: '2024-10-21', match: 'strong', namesService: true }
    const own = { sha256: 'c'.repeat(64), fileName: 'Self.pdf', kind: 'completion', selfIssued: true, certDate: '2024-10-21', familiesNamed: [], performanceRemark: null, match: 'strong', url: cert.url }
    const sel = packWorkFromCriteria([
      criterion('aaaaaaaaaaaaaaaa', [
        wirePick('J1', { certificate: cert }, { certificates: [own] }),
        wirePick('J2', { certificate: cert }, { certificates: [{ ...own, selfIssued: false }] }),
      ]),
    ])
    expect(sel.jobs.map((j) => j.certificate)).toEqual(['', 'Completion certificate dated 21.10.2024'])
  })

  it('labels the order number as the order calls itself, and leaves a number that says what it is alone', () => {
    const sel = packWorkFromCriteria([
      criterion('aaaaaaaaaaaaaaaa', [
        wirePick('J1', {}, { docKind: 'release-order', orderNo: 'ITPO/RO/77' }),
        wirePick('J2', {}, { docKind: 'purchase-order' }),
        wirePick('J3', {}, { docKind: null }),
        wirePick('J4', {}, { orderNo: 'F. No. 12/3/2024' }),
      ]),
    ])
    expect(sel.jobs.map((j) => j.orderRef)).toEqual([
      'RO No. ITPO/RO/77 dated 12.03.2024',
      'PO No. WO/J2/2024 dated 12.03.2024',
      'Order No. WO/J3/2024 dated 12.03.2024',
      'F. No. 12/3/2024 dated 12.03.2024',
    ])
  })

  it('reads each job from its first pick, as the service does', () => {
    const sel = packWorkFromCriteria([
      criterion('aaaaaaaaaaaaaaaa', [wirePick('J1', { title: 'First title' })]),
      criterion('bbbbbbbbbbbbbbbb', [wirePick('J1', { title: 'Second title' })]),
    ])
    expect(sel.jobs.map((j) => j.title)).toEqual(['First title'])
    expect(sel.groups.map((g) => g.jobIds)).toEqual([['J1'], ['J1']])
  })

  it('writes either half of the order reference alone', () => {
    const sel = packWorkFromCriteria([criterion('aaaaaaaaaaaaaaaa', [wirePick('J1', {}, { orderNo: null }), wirePick('J2', {}, { orderDate: null })])])
    expect(sel.jobs.map((j) => j.orderRef)).toEqual(['Dated 12.03.2024', 'WO No. WO/J2/2024'])
  })

  it('leaves out a job whose order file (the order the pick names, else the primary file) is not stored, or that has no file on record', () => {
    const sel = packWorkFromCriteria([
      criterion('aaaaaaaaaaaaaaaa', [
        wirePick('J1', { order: null }, { files: [] }),
        wirePick('J2', { order: null }, { files: [wireFile('f'.repeat(64), { isPrimary: false }), wireFile('d'.repeat(64))] }),
        wirePick('J3', { order: { sha256: 'e'.repeat(64), fileName: 'WO.pdf', url: null, page: null } }, { files: [wireFile('d'.repeat(64)), wireFile('e'.repeat(64), { isPrimary: false, url: null })] }),
        // the order file the pick names is stored even though the primary file is not
        wirePick('J4', { order: { sha256: 'e'.repeat(64), fileName: 'WO.pdf', url: 'https://x/e.pdf', page: 2 } }, { files: [wireFile('d'.repeat(64), { url: null }), wireFile('e'.repeat(64), { isPrimary: false })] }),
      ]),
    ])
    expect(sel.jobs.map((j) => j.jobId)).toEqual(['J2', 'J4'])
    expect(sel.leftOut.map((j) => j.jobId)).toEqual(['J1', 'J3'])
  })

  it('ignores context wording and requirements without picks', () => {
    expect(packWorkFromCriteria([criterion('aaaaaaaaaaaaaaaa', [wirePick('J1')], { isRequirement: false }), criterion('bbbbbbbbbbbbbbbb', [])])).toBe(NO_PACK_WORK)
    expect(packWorkFromCriteria(null)).toBe(NO_PACK_WORK)
    expect(packWorkFromCriteria([])).toBe(NO_PACK_WORK)
  })
})

describe('packWorkSignature', () => {
  it('is equal for the same jobs put in the same way, and differs after a swap', () => {
    const a = packWorkFromCriteria([criterion('aaaaaaaaaaaaaaaa', [wirePick('J1'), wirePick('J2')])])
    const same = packWorkFromCriteria([criterion('aaaaaaaaaaaaaaaa', [wirePick('J1'), wirePick('J2')], { notes: ['a different note'] })])
    const swapped = packWorkFromCriteria([criterion('aaaaaaaaaaaaaaaa', [wirePick('J1'), wirePick('J4')])])
    expect(packWorkSignature(same)).toBe(packWorkSignature(a))
    expect(packWorkSignature(swapped)).not.toBe(packWorkSignature(a))
  })
})

describe('pastWorkPicks', () => {
  it('keeps the latest listing per tender and tells subscribers when it changes', () => {
    const picks = createPastWorkPicks()
    const listing = [criterion('aaaaaaaaaaaaaaaa', [wirePick('J1')])]
    let calls = 0
    const stop = picks.subscribe(() => (calls += 1))
    expect(picks.get('t1')).toBeNull()
    picks.set('t1', listing)
    picks.set('t1', listing)
    expect(picks.get('t1')).toBe(listing)
    expect(picks.get('t2')).toBeNull()
    expect(calls).toBe(1)
    stop()
    picks.set('t1', null)
    expect(calls).toBe(1)
  })
})

describe('bidDate', () => {
  it('prints an ISO day as the bids do, and nothing else', () => {
    expect(bidDate('2026-10-30')).toBe('30.10.2026')
    expect(bidDate('2026-10-30T10:00:00Z')).toBe('30.10.2026')
    expect(bidDate('Oct 2026')).toBe('')
    expect(bidDate(null)).toBe('')
  })
})
