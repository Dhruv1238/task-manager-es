import { describe, expect, it } from 'vitest'
import { Timestamp } from 'firebase/firestore'
import { formatBackendReportRate, mapBackendTenderKpiCharts, mapTenderKpiRoster } from './backendReportMapping'
import type { TenderKpiReport } from '../backendApi'

const report: TenderKpiReport = {
  projects: 1,
  tiles: {
    winRate: { won: 0, lost: 0, rate: 0 },
    onTime: { month: '2026-10', submitted: 1, onTime: 0, unmeasurable: 0, rate: null },
    activeUsers: null,
    cycleTime: { firstQuarter: '2026-Q2', firstMedianDays: 8, latestQuarter: '2026-Q4', latestMedianDays: 6, changePercent: 25 },
  },
  cycleTime: [{ quarter: '2026-Q4', projects: 1, medianDays: 6 }],
  onTime: [{ month: '2026-10', submitted: 1, onTime: 0, unmeasurable: 0, rate: 0 }],
  throughput: [{ quarter: '2026-Q3', closed: 1, activePeople: 2, perHead: 0.5 }],
  rework: [{ quarter: '2026-Q3', closed: 1, averageRounds: 0 }],
  winRate: [{ quarter: '2026-Q4', won: 0, lost: 1, rate: 0 }],
  teamFlow: [{ teamId: 'team-id', name: 'Bids', projects: 1, activeDays: 3, totalDays: 5, efficiency: 60 }],
  activeUsers: [{ month: '2026-05', active: 0, onboarded: 2, rate: 0 }],
  roster: null,
}

describe('WMS tender KPI mapping', () => {
  it('maps all seven server metrics without recalculating percentages or labels', () => {
    const charts = mapBackendTenderKpiCharts(report)
    expect(charts.cycleTime).toEqual([{ label: '2026-Q4', value: 6 }])
    expect(charts.onTime[0]?.value).toBe(0)
    expect(charts.throughput[0]?.value).toBe(0.5)
    expect(charts.rework[0]?.value).toBe(0)
    expect(charts.winRate[0]?.value).toBe(0)
    expect(charts.teamFlow[0]).toEqual({ teamId: 'team-id', teamName: 'Bids', efficiency: 60 })
    expect(charts.activeUsers[0]?.label).toBe('2026-05')
  })

  it('distinguishes null percentage from a real zero', () => {
    expect(formatBackendReportRate(null)).toBe('—')
    expect(formatBackendReportRate(0)).toBe('0.0%')
    expect(formatBackendReportRate(72)).toBe('72.0%')
  })

  it('preserves empty zero-project reports', () => {
    const empty: TenderKpiReport = { ...report, projects: 0, cycleTime: [], onTime: [], throughput: [], rework: [], winRate: [], teamFlow: [], activeUsers: [], roster: null }
    expect(Object.values(mapBackendTenderKpiCharts(empty)).every((series) => series.length === 0)).toBe(true)
  })

  it('keeps unresolved roster IDs with a safe display fallback', () => {
    const rows = mapTenderKpiRoster(['ums-known', 'ums-missing'], [{ uid: 'profile-id', userId: 'ums-known', displayName: 'A Member', email: 'a@example.com', globalRole: 'user', teamIds: [], roleIds: [], status: 'active', createdAt: new Timestamp(0, 0) }])
    expect(rows).toEqual([
      { userId: 'ums-known', displayName: 'A Member', email: 'a@example.com' },
      { userId: 'ums-missing', displayName: 'Unknown user', email: '' },
    ])
  })
})
