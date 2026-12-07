import { Send } from 'lucide-react'
import type { TenderBundle } from '../data/types'
import { daysLabel, daysUntil, urgencyTone } from '../lib/format'
import { Button, Clamp, ClauseChip, MoreList, Pill, Row, Section, SeverityChip, TableWrap } from '../ui/primitives'
import { TD, TH } from '../ui/tones'
import { useToast } from '../ui/useToast'
import { fmtDateText, hasTime, isoDays, notSpecified, queryDeadline } from './values'

/** One line for a section with nothing to list. */
function Nothing({ children }: { children: string }) {
  return <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-fg-subtle">{children}</p>
}

export default function RisksTab({ bundle }: { bundle: TenderBundle }) {
  const { report } = bundle
  const toast = useToast()
  const w = { High: 0, Medium: 1, Low: 2 }
  const risks = [...report.risks].sort((x, y) => w[x.severity] - w[y.severity])
  const high = risks.filter((r) => r.severity === 'High').length
  const medium = risks.filter((r) => r.severity === 'Medium').length
  const low = risks.filter((r) => r.severity === 'Low').length
  const byType = { Missing: 0, Unclear: 0, Contradictory: 0 }
  report.missingUnclear.forEach((m) => {
    byType[m.type] += 1
  })

  // The last date for queries: a real date gets a countdown, anything else is said as the tender says it.
  const queries = report.preBidQueries
  const last = queryDeadline(report.importantDates)
  const lastDay = last ? isoDays(last.date)[0] : undefined
  const daysLeft = lastDay ? daysUntil(lastDay) : null
  const closed = daysLeft !== null && daysLeft < 0
  const lastText = last && lastDay ? `${fmtDateText(last.date)}${hasTime(last.time) ? ` · ${last.time}` : ''}` : ''
  const queryNote = !last
    ? 'Drafted for the department.'
    : lastDay
      ? closed
        ? `Drafted for the department. The last date for queries was ${lastText}.`
        : `Drafted for the department. Last date for queries: ${lastText}.`
      : notSpecified(last.date)
        ? 'Drafted for the department. The tender gives no last date for queries.'
        : `Drafted for the department. Last date for queries: ${last.date}.`

  return (
    <div className="space-y-3">
      {/* §17 */}
      <Section
        id="risks"
        number="17"
        title="Risk analysis"
        navLabel="Risks"
        defaultOpen
        description="Eligibility, commercial, legal, technical and timeline risks, each with a mitigation the owning team can act on."
        summary={
          <>
            <Pill tone={high ? 'danger' : 'neutral'} dot>
              {high} high
            </Pill>
            <Pill tone={medium ? 'warn' : 'neutral'} dot>
              {medium} medium
            </Pill>
            <Pill tone={low ? 'mint' : 'neutral'} dot>
              {low} low
            </Pill>
          </>
        }
      >
        {risks.length === 0 ? (
          <Nothing>No risk was recorded for this tender.</Nothing>
        ) : (
          // Every high risk shows before "Show all"; the toggle takes its own row, left-aligned.
          <MoreList
            items={risks}
            initial={Math.max(6, high)}
            noun="risks"
            className="grid gap-3 md:grid-cols-2 [&>button]:col-span-full [&>button]:justify-self-start"
          >
            {(r) => (
              <div key={r.risk + r.pageClause} className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 p-4">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <SeverityChip severity={r.severity} />
                  <Pill tone="neutral" size="xs">
                    {r.category}
                  </Pill>
                  <ClauseChip refText={r.pageClause} />
                </div>
                <Clamp text={r.risk} lines={3} className="mt-2 text-sm font-medium leading-snug text-fg" />
                <div className="mt-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Mitigation</div>
                <Clamp text={r.mitigation} lines={3} className="mt-0.5 text-xs leading-snug text-fg-muted" />
              </div>
            )}
          </MoreList>
        )}
      </Section>

      {/* §14 */}
      <Section
        id="queries"
        number="14"
        title="Pre-bid queries"
        navLabel="Queries"
        description={queryNote}
        summary={
          <>
            <Pill tone={queries.length ? 'info' : 'neutral'} dot>
              {queries.length} drafted
            </Pill>
            {last && lastDay && !closed && (
              <Pill tone={urgencyTone(daysLeft)} title={`Last date for queries: ${lastText}`}>
                send by {fmtDateText(lastDay)} · {daysLabel(daysLeft)}
              </Pill>
            )}
            {last && lastDay && closed && (
              <Pill tone="neutral" title={`The last date for queries was ${lastText}`}>
                query date passed · {daysLabel(daysLeft)}
              </Pill>
            )}
            {last && !lastDay && (
              <Pill tone="neutral" title={last.date || 'Not specified'}>
                no last date given
              </Pill>
            )}
          </>
        }
        actions={
          <Button
            size="sm"
            variant="primary"
            disabled={queries.length === 0}
            onClick={() => toast(`${queries.length} queries queued for the Tender Cell to send — email draft opens in the full build.`, 'ok')}
          >
            <Send size={13} aria-hidden />
            Send queries
          </Button>
        }
      >
        {queries.length === 0 ? (
          <Nothing>No query was drafted for this tender.</Nothing>
        ) : (
          <TableWrap>
            <colgroup>
              <col className="w-[44%]" />
              <col className="w-[17%]" />
              <col />
              <col className="w-28" />
            </colgroup>
            <thead className="bg-fill-1">
              <tr>
                <th className={TH}>Query</th>
                <th className={TH}>Page / clause</th>
                <th className={TH}>Reason</th>
                <th className={TH}>Status</th>
              </tr>
            </thead>
            <tbody>
              {queries.map((q) => (
                <Row key={q.query}>
                  <td className={`${TD} text-fg`}>
                    <Clamp text={q.query} lines={3} className="leading-snug" />
                  </td>
                  <td className={TD}>
                    <ClauseChip refText={q.pageClause} />
                  </td>
                  <td className={`${TD} text-xs`}>
                    <Clamp text={q.reason} lines={3} className="leading-snug" />
                  </td>
                  <td className={TD}>
                    <Pill tone="info" dot>
                      Drafted
                    </Pill>
                  </td>
                </Row>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Section>

      {/* §15 */}
      <Section
        id="unclear"
        number="15"
        title="Missing, unclear or contradictory"
        navLabel="Unclear"
        description="Anything the RFP does not state, states unclearly, or states differently in two places. Never guessed — logged."
        summary={
          <>
            <Pill tone="neutral">{byType.Missing} missing</Pill>
            <Pill tone={byType.Unclear ? 'warn' : 'neutral'}>{byType.Unclear} unclear</Pill>
            <Pill tone={byType.Contradictory ? 'danger' : 'neutral'}>{byType.Contradictory} contradictory</Pill>
          </>
        }
      >
        {report.missingUnclear.length === 0 ? (
          <Nothing>Nothing missing, unclear or contradictory was logged for this tender.</Nothing>
        ) : (
          <TableWrap>
            <colgroup>
              <col className="w-[30%]" />
              <col className="w-28" />
              <col className="w-[17%]" />
              <col />
              <col className="w-[22%]" />
            </colgroup>
            <thead className="bg-fill-1">
              <tr>
                <th className={TH}>Issue</th>
                <th className={TH}>Type</th>
                <th className={TH}>Page / clause</th>
                <th className={TH}>Impact</th>
                <th className={TH}>Action</th>
              </tr>
            </thead>
            <tbody>
              {report.missingUnclear.map((m) => (
                <Row key={m.issue}>
                  <td className={`${TD} text-fg`}>
                    <Clamp text={m.issue} lines={3} className="leading-snug" />
                  </td>
                  <td className={TD}>
                    <Pill tone={m.type === 'Contradictory' ? 'danger' : m.type === 'Unclear' ? 'warn' : 'neutral'} size="xs">
                      {m.type}
                    </Pill>
                  </td>
                  <td className={TD}>
                    <ClauseChip refText={m.pageClause} />
                  </td>
                  <td className={`${TD} text-xs`}>
                    <Clamp text={m.impact} lines={3} className="leading-snug" />
                  </td>
                  <td className={`${TD} text-xs`}>
                    <Clamp text={m.action} lines={3} className="leading-snug" />
                  </td>
                </Row>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Section>
    </div>
  )
}
