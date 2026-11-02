import { Send } from 'lucide-react'
import type { TenderBundle } from '../data/types'
import { fmtDate } from '../lib/format'
import { Button, Cell, Clamp, ClauseChip, MoreList, Pill, Row, Section, SeverityChip, TableWrap } from '../ui/primitives'
import { TD, TH } from '../ui/tones'
import { useToast } from '../ui/useToast'

export default function RisksTab({ bundle }: { bundle: TenderBundle }) {
  const { report } = bundle
  const toast = useToast()
  const w = { High: 0, Medium: 1, Low: 2 }
  const risks = [...report.risks].sort((x, y) => w[x.severity] - w[y.severity])
  const high = risks.filter((r) => r.severity === 'High').length
  const medium = risks.filter((r) => r.severity === 'Medium').length
  const low = risks.filter((r) => r.severity === 'Low').length
  const queryDeadline = report.importantDates.find((d) => /quer|clarification/i.test(d.event))
  const byType = { Missing: 0, Unclear: 0, Contradictory: 0 }
  report.missingUnclear.forEach((m) => {
    byType[m.type] += 1
  })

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
            <Pill tone="danger" dot>
              {high} high
            </Pill>
            <Pill tone="warn" dot>
              {medium} medium
            </Pill>
            <Pill tone="mint" dot>
              {low} low
            </Pill>
          </>
        }
      >
        <MoreList items={risks} initial={6} noun="risks" className="grid gap-3 md:grid-cols-2">
          {(r) => (
            <div key={r.risk + r.pageClause} className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 p-4">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <SeverityChip severity={r.severity} />
                <Pill tone="neutral" size="xs">
                  {r.category}
                </Pill>
                <ClauseChip refText={r.pageClause} />
              </div>
              <div className="mt-2 line-clamp-2 text-sm font-medium leading-snug text-fg" title={r.risk}>
                {r.risk}
              </div>
              <div className="mt-1.5 text-xs leading-snug text-fg-subtle">
                <span className="font-semibold text-fg-muted">Mitigation · </span>
                <Clamp text={r.mitigation} lines={2} as="span" />
              </div>
            </div>
          )}
        </MoreList>
      </Section>

      {/* §14 */}
      <Section
        id="queries"
        number="14"
        title="Pre-bid queries"
        navLabel="Queries"
        description={
          queryDeadline
            ? `Drafted for the department. Last date for queries: ${fmtDate(queryDeadline.date)}${queryDeadline.time && !/not specified/i.test(queryDeadline.time) ? ` · ${queryDeadline.time}` : ''}.`
            : 'Drafted for the department.'
        }
        summary={
          <>
            <Pill tone="info" dot>
              {report.preBidQueries.length} drafted
            </Pill>
            {queryDeadline && <Pill tone="warn">send by {fmtDate(queryDeadline.date)}</Pill>}
          </>
        }
        actions={
          <Button size="sm" variant="primary" onClick={() => toast(`${report.preBidQueries.length} queries queued for the Tender Cell to send — email draft opens in the full build.`, 'ok')}>
            <Send size={13} />
            Send queries
          </Button>
        }
      >
        <TableWrap>
          <thead className="bg-fill-1">
            <tr>
              <th className={TH}>Query</th>
              <th className={TH}>Page / clause</th>
              <th className={TH}>Reason</th>
              <th className={TH}>Status</th>
            </tr>
          </thead>
          <tbody>
            {report.preBidQueries.map((q) => (
              <Row key={q.query}>
                <td className={`${TD} max-w-[360px] text-fg`}>
                  <Cell text={q.query} lines={3} />
                </td>
                <td className={TD}>
                  <ClauseChip refText={q.pageClause} />
                </td>
                <td className={`${TD} max-w-[320px] text-xs`}>
                  <Cell text={q.reason} />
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
            <Pill tone="warn">{byType.Unclear} unclear</Pill>
            <Pill tone="danger">{byType.Contradictory} contradictory</Pill>
          </>
        }
      >
        <TableWrap>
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
                <td className={`${TD} max-w-[280px] text-fg`}>
                  <Cell text={m.issue} lines={3} />
                </td>
                <td className={TD}>
                  <Pill tone={m.type === 'Contradictory' ? 'danger' : m.type === 'Unclear' ? 'warn' : 'neutral'} size="xs">
                    {m.type}
                  </Pill>
                </td>
                <td className={TD}>
                  <ClauseChip refText={m.pageClause} />
                </td>
                <td className={`${TD} max-w-[240px] text-xs`}>
                  <Cell text={m.impact} />
                </td>
                <td className={`${TD} max-w-[240px] text-xs`}>
                  <Cell text={m.action} />
                </td>
              </Row>
            ))}
          </tbody>
        </TableWrap>
      </Section>
    </div>
  )
}
