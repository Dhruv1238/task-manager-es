import { useState } from 'react'
import { useKpiMetrics } from '../hooks/useKpiMetrics'
import { useTenderKpiReport } from '../hooks/useTenderKpiReport'
import BackendTenderKpiTiles from '../components/charts/BackendTenderKpiTiles'
import { monthLabel } from '../lib/kpi/format'
import KpiDefinitions from '../components/charts/KpiDefinitions'
import KpiHeadlineTiles from '../components/charts/KpiHeadlineTiles'
import KpiPageHeader from '../components/charts/KpiPageHeader'
import TrendLine from '../components/charts/TrendLine'
import TeamFlowBars from '../components/charts/TeamFlowBars'
import { hasBackendCapability } from '../lib/backendPermissions'
import { useAuth } from '../contexts/AuthContext'
import { mapBackendTenderKpiCharts } from '../lib/kpi/backendReportMapping'

export default function KpiReports() {
  return localStorage.getItem('es_access_token') ? <BackendKpiReports /> : <FirebaseKpiReports />
}

function FirebaseKpiReports() {
  // Demo mode swaps every metric input for the deterministic in-memory dataset
  // (lib/kpi/demoData) — same compute pipeline, no Firestore writes. For
  // walking an audience through the metrics before real data accumulates.
  const [demoMode, setDemoMode] = useState(false)
  // Feeds back into the hook: the active-users tile recomputes per month.
  const [userMonth, setUserMonth] = useState<string | null>(null)
  const kpi = useKpiMetrics({ demoMode, userMonth: userMonth ?? undefined })
  const { metrics, loading, collabProjectCount, reportMonths } = kpi

  const cyc = metrics.cycleTime
  const firstCycle = cyc[0]
  const ot = metrics.onTime

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <KpiPageHeader
        title="KPI Reports"
        description={
          <>
            Operational KPIs over the collaborative (tender) flow, computed from project history.
            {loading ? ' Loading…' : ` ${collabProjectCount} collaborative projects in scope.`}
          </>
        }
        demoMode={demoMode}
        onToggleDemo={() => setDemoMode((v) => !v)}
      />

      {/* Headline stat tiles */}
      <KpiHeadlineTiles kpi={kpi} onUserMonthChange={setUserMonth} />

      {/* Trend charts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <TrendLine
          title="Cycle-time reduction"
          subtitle="Median days from created to submitted/closed (excl. on-hold), by cohort quarter"
          data={cyc.map((p) => ({ label: p.quarter, value: p.value }))}
          valueSuffix=" d"
          reference={firstCycle ? { value: firstCycle.value, label: 'baseline' } : undefined}
        />
        <TrendLine
          title="On-time submission rate"
          subtitle="On-time ÷ pursued tenders, by month of submission"
          data={ot.points.map((p) => ({
            label: p.month,
            value: p.rate,
            detail: `${p.onTime} of ${p.total} submitted`,
          }))}
          percent
        />
        <TrendLine
          title="Throughput per head"
          subtitle="Projects closed ÷ active contributors, by quarter"
          data={metrics.throughput.map((p) => ({
            label: p.quarter,
            value: p.perHead,
            detail: `${p.closed} closed ÷ ${p.heads} active`,
          }))}
        />
        <TrendLine
          title="Rework rate trend"
          subtitle="Mean send-backs per closed project, by quarter"
          data={metrics.rework.map((p) => ({ label: p.quarter, value: p.value }))}
        />
        <TrendLine
          title="Win rate"
          subtitle="Awarded ÷ (awarded + lost), by quarter of decision"
          data={metrics.winRate.map((p) => ({
            label: p.quarter,
            value: p.rate,
            detail: `${p.awarded} won of ${p.awarded + p.lost} decided`,
          }))}
          percent
        />
        <TrendLine
          title="Active users trend"
          subtitle="People with ≥1 action ÷ users onboarded by then, by month"
          data={metrics.activeUsers.map((p) => ({
            label: p.month,
            value: p.rate,
            detail: `${p.active} of ${p.onboarded} users`,
          }))}
          percent
        />
        {/* Last, full width: one bar per team makes this the tallest card, and
            a half-column would leave the row beside it empty. */}
        <TeamFlowBars data={metrics.teamFlow} className="lg:col-span-2" />
      </div>

      {/* Definitions — one entry per card, in the order they appear above. */}
      <KpiDefinitions>
        <li>
          <b>Win rate (tile & chart):</b> among tenders the client has decided,{' '}
          <i>wins ÷ (wins + lost)</i>. A win is a project that ever reached <i>Awarded</i> or{' '}
          <i>Completed</i> — completed means the awarded work was delivered, so it counts even when
          the awarded step was skipped. Each project counts once, dated by its first win/loss event.
          Undecided tenders aren't counted.
        </li>
        <li>
          <b>On-time submission (tile & chart):</b> of the tenders we submitted,{' '}
          <i>submitted before its stored deadline ÷ all submitted</i>, by month of submission. The
          tile's month picker defaults to the most recent month that had a submission, so it never
          shows an older month's rate as if it were this one.
          {ot.unmeasurable > 0 &&
            ` (${ot.unmeasurable} submitted project(s) have no deadline stored and are left out.)`}
        </li>
        <li>
          <b>Active users (tile):</b> people who performed ≥1 recorded action in the portal during
          the selected month (created/updated a project or task, moved a stage…) ÷ everyone
          onboarded by the end of that month. Viewing-only visits aren't counted. The month pickers
          on this page go back to {monthLabel(reportMonths[reportMonths.length - 1])}, where portal
          activity starts; the current month is counted to date, so it reads low until the month
          fills out. The tile's <i>Who's active?</i> button opens the named roster behind the
          ratio for the selected month — active, idle, and a CSV export.
        </li>
        <li>
          <b>Median cycle time (tile) / Cycle-time reduction (chart):</b> for each project, days
          from creation until its pitch went out (or it closed) — minus any time on hold. Projects
          are grouped by the quarter they were <i>created</i>; the chart plots each cohort's median
          (typical) value against the first cohort as baseline.
        </li>
        <li>
          <b>Throughput per head (chart), step by step:</b> ① count projects that reached a final
          outcome this quarter (completed, lost, not submitted, or archived) → ② count the distinct
          people who performed ≥1 action in the portal that same quarter → ③ divide ① by ②.{' '}
          <i>Example: 12 projects closed in Q2 and 8 people were active → 12 ÷ 8 = 1.5 projects per
          person.</i> Rising = the same team is clearing more work.
        </li>
        <li>
          <b>Rework rate trend (chart), step by step:</b> every time work is sent back for another
          pass ("request changes" during execution, or "reject — send back" at lead review), the
          project's send-back counter goes up by one. When a project closes, it brings that count
          with it: ① take all projects closed in the quarter → ② average their send-back counts.{' '}
          <i>Example: three projects close with 2, 1 and 0 send-backs → (2+1+0) ÷ 3 = 1.0 send-backs
          per project.</i> Falling = review loops are catching less rework.
        </li>
        <li>
          <b>Active users trend (chart):</b> for each month, distinct people with ≥1 action ÷ how
          many users had been onboarded by that month's end — the adoption trajectory over time.
        </li>
        <li>
          <b>Team flow efficiency (bars), step by step:</b> ① every stage change is timestamped
          automatically, so we know how long a project sat in each stage → ② hands-on stages
          (eligibility review, task setup, execution, lead review) count as <i>active</i>; queue
          stages (awaiting lead decision, ready-for-client) count only toward the total → ③ time on
          hold is removed from both → ④ each attached team's bar = its projects' active time ÷ total
          time. <i>Example: 2d awaiting a lead + 8d execution/reviews + 3d with the client = 8 ÷ 13
          ≈ 62%.</i> Task check-box updates are deliberately not timed — stage timestamps are
          automatic, while task statuses depend on people remembering to update them. Note: a
          project with no team attached counts toward no bar.
        </li>
      </KpiDefinitions>
    </main>
  )
}

function BackendKpiReports() {
  const { backendAccess } = useAuth()
  const canView = hasBackendCapability(backendAccess, 'report_view') || hasBackendCapability(backendAccess, 'app:app_work:report_view')
  const [onTimeMonth, setOnTimeMonth] = useState('')
  const [rosterMonth, setRosterMonth] = useState('')
  const { report, roster, loading, error } = useTenderKpiReport({ onTimeMonth: onTimeMonth || undefined, rosterMonth: rosterMonth || undefined })
  const charts = report ? mapBackendTenderKpiCharts(report) : null
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <KpiPageHeader title="KPI Reports" description="Operational tender KPIs supplied by WMS." demoMode={false} onToggleDemo={() => undefined} showDemoToggle={false} />
      {!canView ? <p role="alert" className="rounded-xl border border-line bg-card p-4 text-sm text-fg-muted">You do not have permission to view reports.</p> : loading && !report ? <p role="status" className="text-sm text-fg-subtle">Loading KPI report…</p> : error && !report ? <p role="alert" className="rounded-xl border border-line bg-card p-4 text-sm text-fg-muted">{error}</p> : report ? <>
        {error && <p role="alert" className="mb-4 rounded-xl border border-line bg-card p-3 text-sm text-fg-muted">{error}</p>}
        <p className="mb-5 text-sm text-fg-muted">{report.projects ?? 0} projects in the report scope{report.zone ?? report.metaData?.report?.zone ? ` · ${report.zone ?? report.metaData?.report?.zone}` : ''}.</p>
        <BackendTenderKpiTiles report={report} roster={roster} onTimeMonth={onTimeMonth} onTimeMonthChange={setOnTimeMonth} rosterMonth={rosterMonth} rosterMonthChange={setRosterMonth} />
        <div className="grid gap-4 lg:grid-cols-2">
          <TrendLine title="Cycle-time reduction" subtitle="WMS median days by cohort quarter" data={charts?.cycleTime ?? []} valueSuffix=" d" reference={report.tiles.cycleTime.firstMedianDays == null ? undefined : { value: report.tiles.cycleTime.firstMedianDays, label: 'baseline' }} />
          <TrendLine title="On-time submission rate" subtitle="WMS percentage by submission month" data={charts?.onTime ?? []} percent percentIsWhole />
          <TrendLine title="Throughput per head" subtitle="WMS projects closed per active person" data={charts?.throughput ?? []} />
          <TrendLine title="Rework rate trend" subtitle="WMS average rounds by quarter" data={charts?.rework ?? []} />
          <TrendLine title="Win rate" subtitle="WMS percentage by decision quarter" data={charts?.winRate ?? []} percent percentIsWhole />
          {report.tiles.activeUsers && <TrendLine title="Active users trend" subtitle="WMS active-user percentage by month" data={charts?.activeUsers ?? []} percent percentIsWhole />}
          <TeamFlowBars data={charts?.teamFlow ?? []} percentIsWhole className="lg:col-span-2" />
        </div>
        <KpiDefinitions>
          <li>All metric values, rates, labels, and calculations shown here are returned by the WMS tender KPI report. The frontend formats the response and does not recalculate the KPI formulas.</li>
          <li>The active-user tile and roster are shown only when WMS returns those fields for this caller.</li>
        </KpiDefinitions>
      </> : null}
    </main>
  )
}
