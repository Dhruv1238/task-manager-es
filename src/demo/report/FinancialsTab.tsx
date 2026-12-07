import { Banknote, Landmark, Percent, Receipt, Shield, Wallet } from 'lucide-react'
import type { FinancialItem, TenderBundle } from '../data/types'
import { BasisChip, Clamp, ClauseChip, Pill, Row, Section, TableWrap } from '../ui/primitives'
import { TD, TH } from '../ui/tones'
import { leadValue, notSpecified, splitAmount } from './values'

/**
 * The six figures a bid is costed around. Each lists the row names to look
 * for, most exact first, because tenders word the same clause differently
 * ("Payment terms", "Payment schedule", "Payment milestone 1").
 */
const HIGHLIGHTS: { label: string; match: RegExp[]; skip?: RegExp; icon: React.ReactNode }[] = [
  { label: 'EMD', match: [/\bEMD\b|earnest|bid security/i], icon: <Shield size={14} /> },
  { label: 'Tender fee', match: [/tender fee|cost of (the )?tender|document fee/i], icon: <Receipt size={14} /> },
  { label: 'Performance security', match: [/performance (security|guarantee|bank)|security deposit/i], icon: <Landmark size={14} /> },
  {
    label: 'Payment terms',
    match: [/payment terms/i, /payment schedule/i, /milestone/i, /payment (basis|trigger)/i],
    icon: <Wallet size={14} />,
  },
  { label: 'Penalty / LD', match: [/penalt|liquidated/i], icon: <Percent size={14} /> },
  {
    label: 'Estimated cost',
    match: [/^(total )?estimated (project |contract |tender )?(cost|value)/i, /estimated (project |contract |tender )?(cost|value)|budget/i],
    // The company's own costing and the security worked out on the estimate are not the tender's estimate.
    skip: /internal|performance|security/i,
    icon: <Banknote size={14} />,
  },
]

function pickHighlight(items: FinancialItem[], h: (typeof HIGHLIGHTS)[number]): FinancialItem | undefined {
  for (const re of h.match) {
    const hit = items.find((i) => re.test(i.item) && !h.skip?.test(i.item))
    if (hit) return hit
  }
  return undefined
}

/** A chip-sized figure for the section header: the stated amount, or the details when they open with one. */
function chipFigure(it: FinancialItem): string {
  if (!notSpecified(it.amount)) return leadValue(it.amount)
  return /^(rs\.?|inr|₹|\d|nil\b)/i.test(it.details.trim()) ? leadValue(it.details) : 'not stated'
}

export default function FinancialsTab({ bundle }: { bundle: TenderBundle }) {
  const { report } = bundle
  const items = report.financial
  const emd = pickHighlight(items, HIGHLIGHTS[0])
  const fee = pickHighlight(items, HIGHLIGHTS[1])
  const stated = items.filter((i) => !notSpecified(i.amount)).length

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
            {emd && (
              <Pill tone="warn" title={notSpecified(emd.amount) ? emd.details : emd.amount}>
                EMD · {chipFigure(emd)}
              </Pill>
            )}
            {fee && (
              <Pill tone="neutral" title={notSpecified(fee.amount) ? fee.details : fee.amount}>
                Fee · {chipFigure(fee)}
              </Pill>
            )}
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {HIGHLIGHTS.map((h) => {
            const it = pickHighlight(items, h)
            const amount = it?.amount && !notSpecified(it.amount) ? splitAmount(it.amount) : null
            return (
              <div key={h.label} className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 p-4">
                <div className="flex items-center gap-2 text-[10.5px] font-medium uppercase tracking-wider text-fg-subtle">
                  <span className="text-brand" aria-hidden>
                    {h.icon}
                  </span>
                  {h.label}
                </div>
                {amount ? (
                  <>
                    {/* The figure first; the words the tender wraps around it sit under it. */}
                    <div className="mt-1.5 line-clamp-2 text-lg font-semibold leading-snug text-fg" title={it?.amount}>
                      {amount.head}
                    </div>
                    {amount.rest && <div className="mt-0.5 text-xs leading-snug text-fg-muted">{amount.rest}</div>}
                  </>
                ) : it && !notSpecified(it.details) ? (
                  <Clamp text={it.details} lines={3} className="mt-1.5 text-sm leading-snug text-fg-muted" />
                ) : (
                  <div className="mt-1.5 text-sm italic text-fg-faint">Not specified</div>
                )}
                {it && amount && !notSpecified(it.details) && <Clamp text={it.details} lines={2} className="mt-1.5 text-xs leading-snug text-fg-subtle" />}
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
        summary={
          <>
            <Pill tone="neutral">{items.length === 1 ? '1 row' : `${items.length} rows`}</Pill>
            {items.length > 0 && <Pill tone="neutral">{stated} with an amount</Pill>}
          </>
        }
      >
        {items.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-fg-subtle">
            No financial clause was found in this tender.
          </p>
        ) : (
          <TableWrap>
            <colgroup>
              <col className="w-[19%]" />
              <col />
              <col className="w-[19%]" />
              <col className="w-[17%]" />
              <col className="w-14" />
            </colgroup>
            <thead className="bg-fill-1">
              <tr>
                <th className={TH}>Item</th>
                <th className={TH}>Details</th>
                <th className={TH}>Amount</th>
                <th className={TH}>Page / clause</th>
                <th className={TH}>Basis</th>
              </tr>
            </thead>
            <tbody>
              {items.map((f) => (
                <Row key={f.item + f.pageClause}>
                  <td className={`${TD} font-medium text-fg`}>{f.item}</td>
                  <td className={`${TD} text-xs`}>
                    {notSpecified(f.details) ? (
                      <span className="italic text-fg-faint">Not specified</span>
                    ) : (
                      <Clamp text={f.details} lines={3} className="leading-snug" />
                    )}
                  </td>
                  <td className={`${TD} font-mono text-xs text-fg`}>
                    {notSpecified(f.amount) ? (
                      <span className="text-fg-faint" title="No amount stated" aria-label="No amount stated">
                        —
                      </span>
                    ) : (
                      f.amount
                    )}
                  </td>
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
        )}
      </Section>
    </div>
  )
}
