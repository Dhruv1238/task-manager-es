import type { TeamFlowDatum } from '../../components/charts/TeamFlowBars'
import type { TrendPoint } from '../../components/charts/TrendLine'
import type { BackendProfile, TenderKpiReport } from '../backendApi'

export interface BackendTenderKpiCharts {
  cycleTime: TrendPoint[]; onTime: TrendPoint[]; throughput: TrendPoint[]; rework: TrendPoint[]; winRate: TrendPoint[]; teamFlow: TeamFlowDatum[]; activeUsers: TrendPoint[]
}

/** Presentation-only mapping. Values and rate calculations remain WMS-owned. */
export function mapBackendTenderKpiCharts(report: TenderKpiReport): BackendTenderKpiCharts {
  return {
    cycleTime: report.cycleTime.map((point) => ({ label: point.quarter, value: point.medianDays })),
    onTime: report.onTime.map((point) => ({ label: point.month, value: point.rate, detail: `${point.onTime} of ${point.submitted} submitted` })),
    throughput: report.throughput.map((point) => ({ label: point.quarter, value: point.perHead, detail: `${point.closed} closed · ${point.activePeople} active` })),
    rework: report.rework.map((point) => ({ label: point.quarter, value: point.averageRounds })),
    winRate: report.winRate.map((point) => ({ label: point.quarter, value: point.rate, detail: `${point.won} won · ${point.lost} lost` })),
    teamFlow: report.teamFlow.flatMap((point) => point.efficiency == null ? [] : [{ teamId: point.teamId, teamName: point.name, efficiency: point.efficiency }]),
    activeUsers: report.activeUsers.map((point) => ({ label: point.month, value: point.rate, detail: `${point.active} of ${point.onboarded} users` })),
  }
}

export function formatBackendReportRate(value: number | null | undefined): string {
  return value == null ? '—' : `${value.toFixed(1)}%`
}

export function mapTenderKpiRoster(userIds: string[], profiles: BackendProfile[]): Array<{ userId: string; displayName: string; email: string }> {
  const byId = new Map(profiles.map((profile) => [profile.userId, profile]))
  return userIds.map((userId) => {
    const profile = byId.get(userId)
    return { userId, displayName: profile?.displayName || profile?.email || 'Unknown user', email: profile?.email ?? '' }
  })
}
