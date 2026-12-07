import { describe, expect, it } from 'vitest'
import type { TenderSummary } from '../api/types'
import { hasRun } from './runFeed'

const base = { kind: 'tender', status: 'ingested', latestRun: null } as unknown as TenderSummary

describe('hasRun', () => {
  it('is false for a never-run upload, an e-mail enquiry and no summary', () => {
    expect(hasRun(base)).toBe(false)
    expect(hasRun({ ...base, kind: 'enquiry' } as TenderSummary)).toBe(false)
    expect(hasRun(undefined)).toBe(false)
  })
  it('is true once a run started, a report exists or a run failed', () => {
    expect(hasRun({ ...base, status: 'running' } as TenderSummary)).toBe(true)
    expect(hasRun({ ...base, status: 'ready' } as TenderSummary)).toBe(true)
    expect(hasRun({ ...base, status: 'failed' } as TenderSummary)).toBe(true)
    expect(hasRun({ ...base, latestRun: { status: 'queued' } } as TenderSummary)).toBe(true)
  })
})
