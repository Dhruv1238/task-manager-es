import { describe, expect, it } from 'vitest'
import { refLabel, weHaveLead } from './format'

describe('refLabel', () => {
  it('keeps the number and drops a reading note after it', () => {
    expect(refLabel('RFP No. 4048/2-8-1035/2026-27 (cover and NIB). The page footer says otherwise')).toBe('RFP No. 4048/2-8-1035/2026-27')
    expect(refLabel('RFP No. CSIR-NIIST/2026-27/ESTIC-01 (GeM bid ID not given)')).toBe('RFP No. CSIR-NIIST/2026-27/ESTIC-01')
    expect(refLabel('GEM/2026/B/8063511')).toBe('GEM/2026/B/8063511')
    expect(refLabel('CSIR-NIIST/2026-27/ESTIC-01; corrigendum 2')).toBe('CSIR-NIIST/2026-27/ESTIC-01')
  })
  it('shows nothing when the text only says no number was found', () => {
    expect(refLabel('Not specified (no tender/NIT number or portal id printed)')).toBe('')
    expect(refLabel('No tender/NIT number printed in D1. D2 carries the bid number')).toBe('')
    expect(refLabel('—')).toBe('')
    expect(refLabel(null)).toBe('')
    expect(refLabel('')).toBe('')
  })
  it('leaves a short or unusual reference alone', () => {
    expect(refLabel('NIT 12')).toBe('NIT 12')
    expect(refLabel('Tender-1.pdf')).toBe('Tender-1.pdf')
  })
})

describe('weHaveLead', () => {
  it('starts at what we have when the service wrote the requirement first', () => {
    expect(weHaveLead('Annual turnover of Rs 50 lakh (p.11 · Sec 6 Sl. 3). What we have: Rs 115.49 Cr in FY23.')).toBe(
      'What we have: Rs 115.49 Cr in FY23.',
    )
  })
  it('leaves any other wording alone', () => {
    expect(weHaveLead('The tender asks for a site visit certificate.')).toBe('The tender asks for a site visit certificate.')
    expect(weHaveLead('What we have: two work orders.')).toBe('What we have: two work orders.')
    expect(weHaveLead('Turnover proof (p.4). What we have:')).toBe('Turnover proof (p.4). What we have:')
    expect(weHaveLead(null)).toBe('')
  })
})
