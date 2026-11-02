import { Banknote, Landmark, Percent, Receipt, Shield, Wallet } from 'lucide-react'
import type { FinancialItem, TenderBundle } from '../data/types'
import { BasisChip, Cell, Clamp, ClauseChip, Pill, Row, Section, TableWrap } from '../ui/primitives'
import { TD, TH } from '../ui/tones'

const notSpecified = (v: string | undefined) => !v || /^not specified/i.test(v.trim())
const short = (v: string, n = 24) => {
  const t = v.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t
}

const HIGHLIGHTS: { label: string; match: RegExp; icon: React.ReactNode }[] = [
  { label: 'EMD', match: /\bEMD\b|earnest|bid security/i, icon: <Shield size={14} /> },
  { label: 'Tender fee', match: /tender fee|cost of (the )?tender|document fee/i, icon: <Receipt size={14} /> },
  { label: 'Performance security', match: /performance (security|guarantee|bank)|security deposit/i, icon: <Landmark size={14} /> },
  { label: 'Payment terms', match: /payment terms|milestone/i, icon: <Wallet size={14} /> },
  { label: 'Penalty / LD', match: /penalt|liquidated/i, icon: <Percent size={14} /> },
  { label: 'Estimated cost', match: /estimated (project )?cost|estimated value|budget/i, icon: <Banknote size={14} /> },
]

function pickHighlight(items: FinancialItem[], re: RegExp): FinancialItem | undefined {
  return items.find((i) => re.test(i.item))
}

export default function FinancialsTab({ bundle }: { bundle: TenderBundle }) {
  const { report } = bundle
  const items = report.financial
  const emd = pickHighlight(items, HIGHLIGHTS[0].match)
  const fee = pickHighlight(items, HIGHLIGHTS[1].match)

  return (
    <div className="space-y-3">
      <Section
        id="fin-highlights"
        number="9"
        title="Financial analysis"
        navLabel="Highlights"
        defaultOpen
        description="Amounts exactly as the RFP states them. Internal cost and margin stay with the vertical head."
        summary={
          <>
            {emd && <Pill tone="warn">EMD · {notSpecified(emd.amount) ? short(emd.details) : short(emd.amount)}</Pill>}
            {fee && <Pill tone="neutral">Fee · {notSpecified(fee.amount) ? short(fee.details, 18) : short(fee.amount)}</Pill>}
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {HIGHLIGHTS.map((h) => {
            const it = pickHighlight(items, h.match)
            const amount = it?.amount && !notSpecified(it.amount) ? it.amount : null
            return (
              <div key={h.label} className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 p-4">
                <div className="flex items-center gap-2 text-[10.5px] font-medium uppercase tracking-wider text-fg-subtle">
                  <span className="text-brand">{h.icon}</span>
                  {h.label}
                </div>
                {amount ? (
                  <div className="mt-1.5 line-clamp-2 text-base font-semibold leading-snug text-fg" title={amount}>
                    {amount}
                  </div>
                ) : it ? (
                  <Clamp text={it.details} lines={2} className="mt-1.5 text-sm text-fg-muted" />
                ) : (
                  <div className="mt-1.5 text-sm italic text-fg-faint">Not specified</div>
                )}
                {it && amount && !notSpecified(it.details) && <Clamp text={it.details} lines={2} className="mt-1 text-xs leading-snug text-fg-subtle" />}
                {it && (
                  <div className="mt-2 flex min-w-0 items-center gap-1.5">
                    <BasisChip basis={it.basis} />
                    <ClauseChip refText={it.pageClause} />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </Section>

      <Section
        id="fin-table"
        eyebrow="Section 9 · full table"
        title="Every financial clause"
        navLabel="Full table"
        summary={<Pill tone="neutral">{items.length} rows</Pill>}
      >
        <TableWrap>
          <thead className="bg-fill-1">
            <tr>
              <th className={TH}>Item</th>
              <th className={TH}>Details</th>
              <th className={TH}>Amount (₹)</th>
              <th className={TH}>Page / clause</th>
              <th className={TH}>Basis</th>
            </tr>
          </thead>
          <tbody>
            {items.map((f) => (
              <Row key={f.item + f.pageClause}>
                <td className={`${TD} max-w-[200px] font-medium text-fg`}>
                  <Cell text={f.item} />
                </td>
                <td className={`${TD} max-w-[420px] text-xs`}>
                  {notSpecified(f.details) ? <span className="italic text-fg-faint">Not specified</span> : <Cell text={f.details} lines={3} />}
                </td>
                <td className={`${TD} max-w-[180px] font-mono text-xs`}>{notSpecified(f.amount) ? '—' : <Cell text={f.amount} />}</td>
                <td className={TD}>
                  <ClauseChip refText={f.pageClause} />
                </td>
                <td className={TD}>
                  <BasisChip basis={f.basis} />
                </td>
              </Row>
            ))}
          </tbody>
        </TableWrap>
      </Section>
    </div>
  )
}
