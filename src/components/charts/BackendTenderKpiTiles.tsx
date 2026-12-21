import { useState } from 'react'
import type { TenderKpiReport } from '../../lib/backendApi'
import { formatBackendReportRate } from '../../lib/kpi/backendReportMapping'
import ActiveUsersPanel from './ActiveUsersPanel'
import KpiStatCard from './KpiStatCard'
import MonthSelect from './MonthSelect'

export default function BackendTenderKpiTiles({ report, roster, onTimeMonth, onTimeMonthChange, rosterMonth, rosterMonthChange }: {
  report: TenderKpiReport
  roster: Array<{ userId: string; displayName?: string; email?: string }>
  onTimeMonth: string
  onTimeMonthChange: (month: string) => void
  rosterMonth: string
  rosterMonthChange: (month: string) => void
}) {
  const [rosterOpen, setRosterOpen] = useState(false)
  const onTimeMonths = report.onTime.map((point) => point.month).filter((month): month is string => typeof month === 'string')
  const activeMonths = report.activeUsers.map((point) => point.month).filter((month): month is string => typeof month === 'string' && month >= '2026-05')
  const active = report.tiles.activeUsers
  const cycle = report.tiles.cycleTime
  const change = cycle.changePercent
  return <>
    <div className={`kpi-print-tiles mb-8 grid gap-4 sm:grid-cols-2 ${active ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
      <KpiStatCard label="Win rate" value={formatBackendReportRate(report.tiles.winRate.rate)} sub={`${report.tiles.winRate.won} won · ${report.tiles.winRate.lost} lost`} info="The percentage is calculated by WMS from tender decisions." />
      <KpiStatCard label="On-time submission" value={formatBackendReportRate(report.tiles.onTime.rate)} sub={`${report.tiles.onTime.onTime}/${report.tiles.onTime.submitted} submitted on time`} info="The percentage and month bucket are supplied by WMS." control={onTimeMonths.length ? <MonthSelect value={onTimeMonth || report.tiles.onTime.month} months={onTimeMonths} onChange={onTimeMonthChange} label="Month for on-time submission" backendLabels /> : undefined} />
      {active && <KpiStatCard label="Active users" value={`${active.active}/${active.onboarded}`} sub={`${formatBackendReportRate(active.rate)} of onboarded users active`} info="Counts and percentage are supplied by WMS." control={activeMonths.length ? <MonthSelect value={rosterMonth || active.month} months={activeMonths} onChange={rosterMonthChange} label="Month for active users" backendLabels /> : undefined} action={report.roster && <button type="button" onClick={() => setRosterOpen(true)} className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-fg-muted transition hover:border-brand-edge hover:text-fg">Who's active?</button>} />}
      <KpiStatCard label="Median cycle time" value={cycle.latestMedianDays == null ? '—' : `${cycle.latestMedianDays} d`} sub={change == null ? 'WMS-reported cycle time' : `${change >= 0 ? '↓' : '↑'} ${Math.abs(change)}% vs baseline`} delta={change == null ? undefined : { value: `${Math.abs(change)}%`, direction: change >= 0 ? 'down' : 'up', good: change >= 0 }} info="Cycle time and improvement direction are supplied by WMS." />
    </div>
    {active && report.roster && <ActiveUsersPanel open={rosterOpen} onClose={() => setRosterOpen(false)} stats={{ active: active.active, total: active.onboarded, rate: active.rate == null ? 0 : active.rate / 100, roster: [] }} month={report.roster.month} isCurrentMonth={false} backendRoster={roster.map((user) => ({ uid: user.userId, displayName: user.displayName, email: user.email }))} backendRosterCount={report.roster.userIds.length} />}
  </>
}
