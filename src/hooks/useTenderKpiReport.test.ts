import { describe, expect, it } from 'vitest'
import { isLatestTenderKpiRequest } from './useTenderKpiReport'

describe('tender KPI request sequencing', () => {
  it('rejects an older response after a newer filter request starts', () => {
    expect(isLatestTenderKpiRequest(2, 1)).toBe(false)
    expect(isLatestTenderKpiRequest(2, 2)).toBe(true)
  })
})
