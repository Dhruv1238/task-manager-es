import { Building2, Database, FileText, Landmark, ScrollText, ShieldAlert, TriangleAlert } from 'lucide-react'
import { useData } from '../data/useData'
import { fmtDate, fmtInr, fmtLakhs } from '../lib/format'
import { Pill, Row, Section, StatTile, TableWrap } from '../ui/primitives'
import { TD, TH, type Tone } from '../ui/tones'
import { SectionNav, SectionProvider } from '../ui/sections'

const TYPE_TONE: Record<string, Tone> = {
  statutory: 'info',
  financial: 'mint',
  experience: 'brandtone',
  declaration: 'accent',
  hr: 'cool',
}
const PRIORITY_TONE: Record<'P0' | 'P1' | 'P2', Tone> = { P0: 'danger', P1: 'warn', P2: 'neutral' }

export default function DocumentVault() {
  const { bundles, company, experience, gaps } = useData()
  const usage = new Map<string, number>()
  bundles.forEach((b) => {
    new Set(b.assessment.documentChecklist.map((d) => d.repositoryId).filter((x): x is string => Boolean(x))).forEach((rid) =>
      usage.set(rid, (usage.get(rid) ?? 0) + 1),
    )
  })
  const latest = [...company.financials].sort((a, b) => b.fy.localeCompare(a.fy))[0]
  const p0 = gaps.missingCompanyDocuments.filter((d) => d.priority === 'P0')

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">Document Vault</div>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-fg">{company.legalName}</h1>
          <p className="mt-1.5 max-w-3xl text-sm text-fg-muted">
            One canonical company profile. Kieth attaches from here, checks validity dates, and tells you what a
            tender needs that the vault does not yet hold.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Pill tone="neutral">CIN {company.cin}</Pill>
          <Pill tone="neutral">PAN {company.pan}</Pill>
          <Pill tone="neutral">GSTIN {company.gstin}</Pill>
        </div>
      </div>

      <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Documents on file" value={company.repository.length} hint={`${company.repository.filter((r) => !r.extractable).length} scanned, image-only`} icon={<Database size={16} />} tone="brandtone" />
        <StatTile label={`Revenue FY ${latest?.fy ?? ''}`} value={fmtLakhs(latest?.revenueFromOperationsLakhs)} hint={`PAT ${fmtLakhs(latest?.profitAfterTaxLakhs)} · net worth ${fmtLakhs(latest?.netWorthLakhs)}`} icon={<Landmark size={16} />} tone="mint" />
        <StatTile label="Work orders on record" value={experience.overall.count} hint={`${experience.overall.distinctClients} clients · ${experience.overall.fyRange}`} icon={<ScrollText size={16} />} tone="info" />
        <StatTile label="Must-have gaps" value={p0.length} hint="documents most tenders demand that the vault lacks" icon={<ShieldAlert size={16} />} tone={p0.length ? 'danger' : 'success'} />
      </div>

      <SectionProvider>
        <div className="ti-glass sticky top-14 z-20 -mx-4 mt-6 border-y border-line px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          <SectionNav />
        </div>
        <div className="mt-4 space-y-3">
        <Section id="company" eyebrow="Identity" title="Company profile" navLabel="Profile" defaultOpen description={`${company.constitution} · incorporated ${fmtDate(company.incorporationDate)} · ${company.yearsInOperation} in operation`}>
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-xl border border-line-subtle bg-fill-1 p-4 md:col-span-1">
              <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                <Building2 size={12} />
                Offices
              </div>
              <div className="mt-2 text-sm text-fg">{company.corporateOffice}</div>
              <div className="mt-1 text-xs text-fg-subtle">Registered: {company.registeredOffice}</div>
              <div className="mt-3 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Directors</div>
              <ul className="mt-1 space-y-0.5 text-sm text-fg-muted">
                {company.directors.map((d) => (
                  <li key={d.name}>
                    {d.name} <span className="text-xs text-fg-subtle">· {d.designation}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-line-subtle bg-fill-1 p-4 md:col-span-2">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Capabilities the company certifies</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {company.capabilities.map((c) => (
                  <Pill key={c} tone="brandtone" size="xs">
                    {c}
                  </Pill>
                ))}
              </div>
              <div className="mt-3 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Manpower</div>
              <div className="mt-1 text-2xl font-semibold tracking-tight text-fg">{company.manpower.inHouseProfessionals}</div>
              <ul className="mt-1 list-inside list-disc text-xs text-fg-subtle">
                {company.manpower.claims.slice(0, 3).map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          </div>
        </Section>

        <Section id="repo-docs" eyebrow="Repository" title="Documents on file" navLabel="Documents" summary={<Pill tone="neutral">{company.repository.length} on file</Pill>} description="Statutory, financial, HR and experience documents on file, with how many live tenders use each.">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {company.repository.map((r) => {
              const used = usage.get(r.id) ?? 0
              return (
                <div key={r.id} className="flex flex-col rounded-xl border border-line-subtle bg-fill-1 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 text-sm font-medium text-fg">
                      <FileText size={14} className="mt-0.5 shrink-0 text-brand" />
                      <span className="leading-snug">{r.name}</span>
                    </div>
                    <Pill tone={TYPE_TONE[r.type] ?? 'neutral'} size="xs">
                      {r.type}
                    </Pill>
                  </div>
                  <div className="mt-2 truncate rounded-lg bg-surface px-2 py-1.5 font-mono text-[11px] text-fg-subtle" title={r.file}>
                    {r.file}
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    <dt className="text-fg-subtle">Issued</dt>
                    <dd className="text-fg-muted">{r.issuedOn || '—'}</dd>
                    <dt className="text-fg-subtle">Valid till</dt>
                    <dd className="text-fg-muted">{r.validTill || '—'}</dd>
                    <dt className="text-fg-subtle">Pages</dt>
                    <dd className="text-fg-muted">{r.pages}</dd>
                  </dl>
                  {r.notes && <div className="mt-2 line-clamp-5 text-xs leading-snug text-fg-subtle" title={r.notes}>{r.notes}</div>}
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line-subtle pt-2.5">
                    {!r.extractable && (
                      <Pill tone="orange" size="xs">
                        <TriangleAlert size={10} />
                        image-only scan
                      </Pill>
                    )}
                    <Pill tone={used ? 'success' : 'neutral'} size="xs">
                      {used ? `used in ${used} tender${used > 1 ? 's' : ''}` : 'not yet used'}
                    </Pill>
                  </div>
                </div>
              )
            })}
          </div>
        </Section>

        <Section id="financials" eyebrow="Financials" title="Audited statements" navLabel="Financials" summary={<Pill tone="mint">{company.financials.length} FYs</Pill>} description={company.turnoverCertificate.note}>
          <TableWrap>
            <thead className="bg-fill-1">
              <tr>
                <th className={TH}>FY</th>
                <th className={TH}>Revenue from operations</th>
                <th className={TH}>Total income</th>
                <th className={TH}>PBT</th>
                <th className={TH}>PAT</th>
                <th className={TH}>Net worth</th>
                <th className={TH}>Confidence</th>
              </tr>
            </thead>
            <tbody>
              {[...company.financials].sort((a, b) => b.fy.localeCompare(a.fy)).map((f) => (
                <Row key={f.fy}>
                  <td className={`${TD} font-medium text-fg`}>{f.fy}</td>
                  <td className={`${TD} font-mono text-xs`}>{fmtLakhs(f.revenueFromOperationsLakhs)}</td>
                  <td className={`${TD} font-mono text-xs`}>{fmtLakhs(f.totalIncomeLakhs)}</td>
                  <td className={`${TD} font-mono text-xs`}>{fmtLakhs(f.profitBeforeTaxLakhs)}</td>
                  <td className={`${TD} font-mono text-xs`}>{fmtLakhs(f.profitAfterTaxLakhs)}</td>
                  <td className={`${TD} font-mono text-xs`}>{fmtLakhs(f.netWorthLakhs)}</td>
                  <td className={TD}>
                    <Pill tone={f.confidence === 'high' ? 'success' : f.confidence === 'medium' ? 'warn' : 'danger'} size="xs" dot>
                      {f.confidence}
                    </Pill>
                  </td>
                </Row>
              ))}
            </tbody>
          </TableWrap>
          <div className="mt-2 text-xs text-fg-subtle">
            Average turnover ({company.averageTurnoverLakhs.years.join(', ')}): {fmtLakhs(company.averageTurnoverLakhs.value)} · {company.averageTurnoverLakhs.note}
          </div>
        </Section>

        <Section id="experience" eyebrow="Experience" title="Work orders by category" navLabel="Experience" summary={<Pill tone="brandtone">{experience.overall.count} orders</Pill>} description={`${experience.overall.count} orders · ${fmtInr(experience.overall.totalInr)} total where values are stated · ${experience.overall.govtShare}`}>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            {experience.categories.map((c) => (
              <div key={c.category} className="rounded-xl border border-line-subtle bg-fill-1 p-4">
                <div className="text-sm font-semibold text-fg">{c.category}</div>
                <div className="mt-2 text-2xl font-semibold tracking-tight text-fg">{c.aggregates.count}</div>
                <div className="text-xs text-fg-subtle">work orders · {fmtInr(c.aggregates.totalInr)}</div>
                <div className="mt-2 text-xs text-fg-muted">
                  Largest: {fmtInr(c.aggregates.largestInr)} <span className="text-fg-subtle">· {c.aggregates.largestClient}</span>
                </div>
                <Pill tone={c.aggregates.withCompletionCertificate ? 'success' : 'warn'} size="xs" className="mt-2">
                  {c.aggregates.withCompletionCertificate} with completion certificate
                </Pill>
              </div>
            ))}
          </div>
          <div className="mt-4">
            <div className="mb-2 text-xs font-semibold text-fg">Top clients</div>
            <div className="flex flex-wrap gap-1.5">
              {experience.overall.topClients.slice(0, 10).map((c) => (
                <Pill key={c.client} tone="neutral" size="xs">
                  {c.client} · {c.orders}
                </Pill>
              ))}
            </div>
          </div>
        </Section>

        <Section
          id="gaps"
          eyebrow="Profile completeness"
          title="What Kieth still needs to decide eligibility on its own"
          navLabel="Gaps"
          defaultOpen
          summary={
            <Pill tone={p0.length ? 'danger' : 'success'} dot>
              {p0.length} must-have gaps
            </Pill>
          }
          description={gaps.verdictSentence}
        >
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <div className="mb-2 text-xs font-semibold text-fg">Missing company documents</div>
              <TableWrap>
                <thead className="bg-fill-1">
                  <tr>
                    <th className={TH}>Document</th>
                    <th className={TH}>Priority</th>
                    <th className={TH}>Why it is needed</th>
                    <th className={TH}>Asked for by</th>
                  </tr>
                </thead>
                <tbody>
                  {gaps.missingCompanyDocuments.map((d) => (
                    <Row key={d.document}>
                      <td className={`${TD} font-medium text-fg`}>{d.document}</td>
                      <td className={TD}>
                        <Pill tone={PRIORITY_TONE[d.priority]} size="xs" dot>
                          {d.priority} · {d.typicalFrequency}
                        </Pill>
                      </td>
                      <td className={`${TD} max-w-[320px] text-xs`}>{d.whyNeeded}</td>
                      <td className={`${TD} text-xs`}>{d.whichTendersAskForIt.join(', ')}</td>
                    </Row>
                  ))}
                </tbody>
              </TableWrap>
            </div>
            <div className="space-y-4">
              <div className="rounded-xl border border-line-subtle bg-fill-1 p-4">
                <div className="text-xs font-semibold text-fg">Data-quality issues</div>
                <ul className="mt-2 space-y-2 text-xs text-fg-muted">
                  {gaps.dataQualityIssues.map((i) => (
                    <li key={i.issue}>
                      <span className="text-fg">{i.issue}</span>
                      <span className="block text-fg-subtle">{i.fix}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl border border-line-subtle bg-fill-1 p-4">
                <div className="text-xs font-semibold text-fg">Not in any document</div>
                <ul className="mt-2 space-y-2 text-xs text-fg-muted">
                  {gaps.informationNotInAnyDocument.map((i) => (
                    <li key={i.item}>
                      <span className="text-fg">{i.item}</span>
                      <span className="block text-fg-subtle">{i.whereItComesFrom}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
          <div className="mt-4 rounded-xl border border-line-subtle bg-fill-1 p-4">
            <div className="text-xs font-semibold text-fg">Structured profile fields the system should keep (with validity dates)</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {gaps.structuredProfileNeeded.map((f) => (
                <Pill key={f.field} tone="accent" size="xs" title={`${f.example} — ${f.why}`}>
                  {f.field}
                </Pill>
              ))}
            </div>
            <ul className="mt-3 list-inside list-disc text-xs text-fg-subtle">
              {gaps.recommendedRepositoryModel.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        </Section>
        </div>
      </SectionProvider>
    </div>
  )
}
