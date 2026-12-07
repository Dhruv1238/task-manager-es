import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Building2, Database, FileText, FolderArchive, Landmark, Search, ScrollText, ShieldAlert, TriangleAlert } from 'lucide-react'
import { useData } from '../data/useData'
import { useRunFeed } from '../lib/runFeed'
import { fmtCount } from '../lib/archive'
import { fmtDate, fmtInr, fmtLakhs } from '../lib/format'
import { useArchiveOverview } from '../lib/useArchiveOverview'
import { ArchiveSearchBody } from './ArchiveSearch'
import { Clamp, EmptyState, Pill, Row, Section, StatTile, TableWrap } from '../ui/primitives'
import { TD, TH, type Tone } from '../ui/tones'
import { SectionNav, SectionProvider } from '../ui/sections'

const TYPE_TONE: Record<string, Tone> = {
  statutory: 'info',
  financial: 'mint',
  experience: 'brandtone',
  declaration: 'accent',
  hr: 'cool',
}
const TYPE_LABEL: Record<string, string> = {
  statutory: 'Statutory',
  financial: 'Financial',
  experience: 'Experience',
  declaration: 'Declaration',
  hr: 'HR',
}
type Priority = 'P0' | 'P1' | 'P2'
const PRIORITIES: Priority[] = ['P0', 'P1', 'P2']
const PRIORITY_TONE: Record<Priority, Tone> = { P0: 'danger', P1: 'warn', P2: 'neutral' }
const PRIORITY_LABEL: Record<Priority, string> = { P0: 'Must have', P1: 'Important', P2: 'Good to have' }

/** "most" → "Most tenders", "almost every tender" → "Almost every tender". */
function frequencyLabel(raw: string): string {
  const t = raw.trim()
  if (!t) return ''
  const full = /tender/i.test(t) ? t : `${t} tenders`
  return full[0].toUpperCase() + full.slice(1)
}

const ACRONYMS: Record<string, string> = { ca: 'CA', fy: 'FY', msme: 'MSME', gst: 'GST', hr: 'HR' }
/** "financialsByFY" → "Financials by FY": profile field keys read as plain labels. */
function fieldLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((w) => ACRONYMS[w.toLowerCase()] ?? w.toLowerCase())
  if (!words.length) return key
  return [words[0][0].toUpperCase() + words[0].slice(1), ...words.slice(1)].join(' ')
}

/** "estic (Stage 1 Sl. 6(b); Annexure 4)" → the tender's short name and where in it the document is asked for. */
function askedBy(raw: string): { tender: string; where: string } {
  const m = /^([a-z][a-z0-9-]{1,14})\s*\(([\s\S]*)\)\s*$/.exec(raw.trim())
  return m ? { tender: m[1].toUpperCase(), where: m[2] } : { tender: '', where: raw }
}

/**
 * Live mode: a document note as a client would read it. The notes were written for the team and
 * carry remarks about the state of a paper ("undated", "scanned images", "self-declared"); those
 * sentences are dropped and the facts (what the document is, its scope and counts) stay.
 */
function plainNote(raw: string): string {
  const internal = /undated|no udin|scanned|garbled|ocr\b|cannot be read|not readable|unsigned|reissue|before submission/i
  const kept = raw
    .split(/(?<=\.)\s+/)
    .filter((sentence) => !internal.test(sentence))
    .join(' ')
  return kept.replace(/\bSelf-declared (list|register)\b/i, 'List').replace(/^list of/, 'List of').trim()
}

/** A date cell worth showing: the "—" and "Undated" placeholders are left out in live mode. */
const hasDate = (v: string | undefined | null): v is string => Boolean(v) && !/^(—|-|undated|n\/a)$/i.test((v ?? '').trim())

const SUBHEAD = 'text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle'
/** First cell of a table row: same box as TD, but in the full text colour so the row's name leads. */
const TD_LEAD = 'px-3 py-2.5 align-top text-sm font-medium text-fg'
const CHIP =
  'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring'

type VaultView = 'search' | 'company'
const VIEWS: { id: VaultView; label: string; icon: ReactNode }[] = [
  { id: 'search', label: 'Search the vault', icon: <Search size={14} aria-hidden /> },
  { id: 'company', label: 'Company profile', icon: <Building2 size={14} aria-hidden /> },
]

/** The two views of the live vault as a compact segmented control; the choice lives in the URL (?view=). */
function ViewTabs({ view, onChange }: { view: VaultView; onChange: (v: VaultView) => void }) {
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const next = VIEWS[(VIEWS.findIndex((v) => v.id === view) + (e.key === 'ArrowRight' ? 1 : VIEWS.length - 1)) % VIEWS.length]
    onChange(next.id)
    document.getElementById(`vault-tab-${next.id}`)?.focus()
  }
  return (
    <div role="tablist" aria-label="Document Vault views" onKeyDown={onKey} className="inline-flex max-w-full rounded-xl border border-line bg-fill-1 p-1">
      {VIEWS.map((v) => {
        const on = v.id === view
        return (
          <button
            key={v.id}
            id={`vault-tab-${v.id}`}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls="vault-panel"
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(v.id)}
            className={`inline-flex min-h-9 items-center gap-2 whitespace-nowrap rounded-lg border px-3.5 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring sm:px-4 ${
              on ? 'border-brand-edge bg-brand-soft text-fg' : 'border-transparent text-fg-muted hover:bg-fill-2 hover:text-fg'
            }`}
          >
            <span className={on ? 'text-brand' : 'text-fg-subtle'}>{v.icon}</span>
            {v.label}
          </button>
        )
      })}
    </div>
  )
}

const PLACEHOLDER = <span className="ti-shimmer inline-block h-7 w-20 rounded align-middle" role="status" aria-label="Loading" />

export default function DocumentVault() {
  const { live, company, experience, gaps } = useData()
  const [params, setParams] = useSearchParams()
  const view: VaultView = live && params.get('view') === 'company' ? 'company' : 'search'
  const setView = (v: VaultView) => {
    const next = new URLSearchParams(params)
    if (v === 'company') next.set('view', 'company')
    else next.delete('view')
    setParams(next)
  }
  const overview = useArchiveOverview(live)
  const { bundles } = useRunFeed()
  const usage = new Map<string, number>()
  bundles.forEach((b) => {
    new Set(b.assessment.documentChecklist.map((d) => d.repositoryId).filter((x): x is string => Boolean(x))).forEach((rid) =>
      usage.set(rid, (usage.get(rid) ?? 0) + 1),
    )
  })
  const latest = [...company.financials].sort((a, b) => b.fy.localeCompare(a.fy))[0]
  const p0 = gaps.missingCompanyDocuments.filter((d) => d.priority === 'P0')
  const [priority, setPriority] = useState<Priority | 'all'>('all')
  const scanned = company.repository.filter((r) => !r.extractable).length
  const missing = gaps.missingCompanyDocuments.filter((d) => priority === 'all' || d.priority === priority)

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">Document Vault</div>
      <h1 className="mt-1 break-words text-3xl font-semibold tracking-tight text-fg">{company.legalName}</h1>
      <p className="mt-1.5 max-w-3xl text-sm text-fg-muted">
        {live
          ? 'Everything the company holds for bidding: past tenders, what was submitted, work orders, certificates and company papers. Search all of it here, and Kieth attaches from it and checks validity dates.'
          : 'One company profile for every bid. Kieth attaches documents from here and checks their validity dates, and tells you what a tender needs that the vault does not hold yet.'}
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Pill tone="neutral">CIN {company.cin}</Pill>
        <Pill tone="neutral">PAN {company.pan}</Pill>
        <Pill tone="neutral">GSTIN {company.gstin}</Pill>
      </div>

      <div className={`mt-6 grid gap-3 sm:grid-cols-2 ${live ? (overview.state === 'unavailable' ? 'lg:grid-cols-3' : 'lg:grid-cols-4') : 'lg:grid-cols-4'}`}>
        {live && overview.state !== 'unavailable' ? (
          <>
            <StatTile
              label="Documents in the vault"
              value={overview.state === 'ready' ? fmtCount(overview.counts.files) : PLACEHOLDER}
              hint={overview.state === 'ready' ? `${fmtCount(overview.counts.linkedFiles)} with a stored original` : undefined}
              icon={<Database size={16} />}
              tone="brandtone"
            />
            <StatTile
              label="Past tenders"
              value={overview.state === 'ready' ? fmtCount(overview.counts.tenders) : PLACEHOLDER}
              hint={overview.state === 'ready' ? 'tender papers and what we submitted' : undefined}
              icon={<FolderArchive size={16} />}
              tone="info"
            />
            <StatTile
              label="Work-order documents"
              value={overview.state === 'ready' ? (overview.workOrders !== null ? fmtCount(overview.workOrders) : overview.workOrdersLoading ? PLACEHOLDER : '—') : PLACEHOLDER}
              hint={overview.state === 'ready' && overview.workOrders !== null ? 'files; one order can have several' : undefined}
              icon={<ScrollText size={16} />}
              tone="success"
            />
            <StatTile label={`Revenue FY ${latest?.fy ?? ''}`} value={fmtLakhs(latest?.revenueFromOperationsLakhs)} hint={`PAT ${fmtLakhs(latest?.profitAfterTaxLakhs)} · net worth ${fmtLakhs(latest?.netWorthLakhs)}`} icon={<Landmark size={16} />} tone="mint" />
          </>
        ) : (
          <>
            <StatTile label="Documents on file" value={company.repository.length} hint={live ? 'statutory, financial, HR and experience' : scanned ? `${scanned} scanned ${scanned === 1 ? 'image' : 'images'}, text not readable` : 'all with readable text'} icon={<Database size={16} />} tone="brandtone" />
            <StatTile label={`Revenue FY ${latest?.fy ?? ''}`} value={fmtLakhs(latest?.revenueFromOperationsLakhs)} hint={`PAT ${fmtLakhs(latest?.profitAfterTaxLakhs)} · net worth ${fmtLakhs(latest?.netWorthLakhs)}`} icon={<Landmark size={16} />} tone="mint" />
            <StatTile label="Work orders on record" value={experience.overall.count} hint={`${experience.overall.distinctClients} clients · ${experience.overall.fyRange}`} icon={<ScrollText size={16} />} tone="info" />
            {!live && <StatTile label="Must-have gaps" value={p0.length} hint="needed by most tenders, not on file" icon={<ShieldAlert size={16} />} tone={p0.length ? 'danger' : 'success'} />}
          </>
        )}
      </div>

      {live && (
        <div className="mt-6">
          <ViewTabs view={view} onChange={setView} />
        </div>
      )}

      {live && view === 'search' ? (
        <div id="vault-panel" role="tabpanel" aria-labelledby="vault-tab-search" className="mt-5">
          <ArchiveSearchBody embedded />
        </div>
      ) : (
      <div id="vault-panel" role={live ? 'tabpanel' : undefined} aria-labelledby={live ? 'vault-tab-company' : undefined}>
      <SectionProvider>
        <div className="ti-glass sticky top-14 z-20 -mx-4 mt-6 border-y border-line px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          <SectionNav />
        </div>
        <div className="mt-4 space-y-3">
        <Section id="company" eyebrow="Identity" title="Company profile" navLabel="Profile" defaultOpen description={`${company.constitution} · incorporated ${fmtDate(company.incorporationDate)} · ${company.yearsInOperation} in operation`}>
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-xl border border-line-subtle bg-fill-1 p-4 md:col-span-1">
              <div className={`flex items-center gap-2 ${SUBHEAD}`}>
                <Building2 size={12} />
                Offices
              </div>
              <div className="mt-2 text-sm text-fg">{company.corporateOffice}</div>
              <div className="mt-1 text-xs text-fg-subtle">Registered: {company.registeredOffice}</div>
              <div className={`mt-3 ${SUBHEAD}`}>Directors</div>
              <ul className="mt-1 space-y-0.5 text-sm text-fg-muted">
                {company.directors.map((d) => (
                  <li key={d.name}>
                    {d.name} <span className="text-xs text-fg-subtle">· {d.designation}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-line-subtle bg-fill-1 p-4 md:col-span-2">
              <div className={SUBHEAD}>{live ? 'Capabilities' : 'Capabilities the company certifies'}</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {company.capabilities.map((c) => (
                  <Pill key={c} tone="brandtone" size="xs" title={c}>
                    {c}
                  </Pill>
                ))}
              </div>
              <div className={`mt-3 ${SUBHEAD}`}>Manpower</div>
              <div className="mt-1 text-2xl font-semibold tracking-tight text-fg">{company.manpower.inHouseProfessionals}</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-fg-subtle">
                {company.manpower.claims.slice(0, 3).map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          </div>
        </Section>

        <Section id="repo-docs" eyebrow={live ? 'Standing documents' : 'Company documents'} title={live ? `Standing company documents · ${company.repository.length}` : 'Documents on file'} navLabel="Documents" summary={live ? undefined : <Pill tone="neutral">{company.repository.length} on file</Pill>} description={live ? 'The papers Kieth attaches to bids automatically: statutory, financial, HR and experience documents. The rest of what the company holds is in Search the vault.' : 'Statutory, financial, HR and experience documents on file, with how many live tenders use each.'}>
          {company.repository.length === 0 && (
            <EmptyState icon={<FileText size={20} />} title="No documents on file yet" body="Company documents will be listed here once they are added to the vault." />
          )}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {company.repository.map((r) => {
              const used = usage.get(r.id) ?? 0
              const note = live ? plainNote(r.notes ?? '') : r.notes
              return (
                <div key={r.id} className="flex flex-col rounded-xl border border-line-subtle bg-fill-1 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2 text-sm font-medium text-fg">
                      <FileText size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden />
                      <span className="min-w-0 break-words leading-snug">{r.name}</span>
                    </div>
                    <Pill tone={TYPE_TONE[r.type] ?? 'neutral'} size="xs" className="mt-0.5 shrink-0">
                      {TYPE_LABEL[r.type] ?? r.type}
                    </Pill>
                  </div>
                  <div className="mt-2 truncate rounded-lg bg-surface px-2 py-1.5 font-mono text-[11px] text-fg-subtle" title={r.file}>
                    {r.file}
                  </div>
                  <dl className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                    {(!live || hasDate(r.issuedOn)) && (
                      <>
                        <dt className="text-fg-subtle">Issued</dt>
                        <dd className="text-fg-muted">{fmtDate(r.issuedOn)}</dd>
                      </>
                    )}
                    {(!live || hasDate(r.validTill)) && (
                      <>
                        <dt className="text-fg-subtle">Valid till</dt>
                        <dd className="text-fg-muted">{fmtDate(r.validTill)}</dd>
                      </>
                    )}
                    <dt className="text-fg-subtle">Pages</dt>
                    <dd className="text-fg-muted">{r.pages}</dd>
                  </dl>
                  {note && <div className="mt-2 line-clamp-5 text-xs leading-snug text-fg-subtle" title={note}>{note}</div>}
                  <div className="mt-auto pt-3">
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-line-subtle pt-2.5">
                      {(!live || used > 0) && (
                        <Pill tone={used ? 'success' : 'neutral'} size="xs">
                          {used ? `Used in ${used} tender${used > 1 ? 's' : ''}` : 'Not used yet'}
                        </Pill>
                      )}
                      {!live && !r.extractable && (
                        <Pill tone="orange" size="xs" title="Scanned image: the text in this file cannot be read or searched">
                          <TriangleAlert size={10} />
                          Scanned image
                        </Pill>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </Section>

        <Section id="financials" eyebrow="Financials" title="Audited statements" navLabel="Financials" summary={<Pill tone="mint">{company.financials.length} {company.financials.length === 1 ? 'year' : 'years'}</Pill>} description={live ? `CA turnover certificate by ${company.turnoverCertificate.issuedBy}, covering FY ${company.turnoverCertificate.coversFYs.join(', ')}.` : company.turnoverCertificate.note}>
          <TableWrap>
            <thead className="bg-fill-1">
              <tr>
                <th className={TH}>FY</th>
                <th className={TH}>Revenue from operations</th>
                <th className={TH}>Total income</th>
                <th className={TH} title="Profit before tax">PBT</th>
                <th className={TH} title="Profit after tax">PAT</th>
                <th className={TH}>Net worth</th>
                {!live && <th className={TH} title="How reliably the figure could be read from the audited statements">Confidence</th>}
              </tr>
            </thead>
            <tbody>
              {[...company.financials].sort((a, b) => b.fy.localeCompare(a.fy)).map((f) => (
                <Row key={f.fy}>
                  <td className={`${TD_LEAD} whitespace-nowrap`}>{f.fy}</td>
                  <td className={`${TD} font-mono text-xs`}>{fmtLakhs(f.revenueFromOperationsLakhs)}</td>
                  <td className={`${TD} font-mono text-xs`}>{fmtLakhs(f.totalIncomeLakhs)}</td>
                  <td className={`${TD} font-mono text-xs`}>{fmtLakhs(f.profitBeforeTaxLakhs)}</td>
                  <td className={`${TD} font-mono text-xs`}>{fmtLakhs(f.profitAfterTaxLakhs)}</td>
                  <td className={`${TD} font-mono text-xs`}>{fmtLakhs(f.netWorthLakhs)}</td>
                  {!live && (
                    <td className={TD}>
                      <Pill tone={f.confidence === 'high' ? 'success' : f.confidence === 'medium' ? 'warn' : 'danger'} size="xs" dot className="capitalize">
                        {f.confidence}
                      </Pill>
                    </td>
                  )}
                </Row>
              ))}
            </tbody>
          </TableWrap>
          <div className="mt-2.5 text-xs text-fg-subtle">
            <span className="font-medium text-fg">
              Average turnover ({company.averageTurnoverLakhs.years.join(', ')}): {fmtLakhs(company.averageTurnoverLakhs.value)}
            </span>{' '}
            · {company.averageTurnoverLakhs.note}
          </div>
        </Section>

        <Section id="experience" eyebrow="Experience" title="Work orders by category" navLabel="Experience" summary={<Pill tone="brandtone">{experience.overall.count} orders</Pill>} description={`${experience.overall.count} orders · ${fmtInr(experience.overall.totalInr)} total where values are stated${live ? '' : ` · ${experience.overall.govtShare}`}`}>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            {experience.categories.map((c) => (
              <div key={c.category} className="rounded-xl border border-line-subtle bg-fill-1 p-4">
                <div className="text-sm font-semibold text-fg">{c.category}</div>
                <div className="mt-2 text-2xl font-semibold tracking-tight text-fg">{c.aggregates.count}</div>
                <div className="text-xs text-fg-subtle">work orders · {fmtInr(c.aggregates.totalInr)}</div>
                <div className="mt-2 break-words text-xs text-fg-muted">
                  Largest: {fmtInr(c.aggregates.largestInr)} <span className="text-fg-subtle">· {c.aggregates.largestClient}</span>
                </div>
                <Pill tone={c.aggregates.withCompletionCertificate ? 'success' : live ? 'neutral' : 'warn'} size="xs" className="mt-2">
                  {c.aggregates.withCompletionCertificate} with completion certificate
                </Pill>
              </div>
            ))}
          </div>
          <div className="mt-4">
            <div className="mb-2 text-xs font-semibold text-fg">Top clients by order value</div>
            <div className="flex flex-wrap gap-1.5">
              {experience.overall.topClients.slice(0, 10).map((c) => (
                <Pill key={c.client} tone="neutral" size="xs" title={`${c.client}: ${fmtInr(c.totalInr)} across ${c.orders} work order${c.orders === 1 ? '' : 's'}`}>
                  {c.client} · {fmtInr(c.totalInr)} · {c.orders} {c.orders === 1 ? 'order' : 'orders'}
                </Pill>
              ))}
            </div>
          </div>
        </Section>

        {!live && (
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
          <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="text-xs font-semibold text-fg">Missing company documents</div>
            {gaps.missingCompanyDocuments.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show missing documents by priority">
                {(['all', ...PRIORITIES] as const).map((p) => {
                  const n = p === 'all' ? gaps.missingCompanyDocuments.length : gaps.missingCompanyDocuments.filter((d) => d.priority === p).length
                  const on = priority === p
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPriority(p)}
                      aria-pressed={on}
                      className={`${CHIP} ${on ? 'border-brand-edge bg-brand-soft text-fg' : 'border-line bg-fill-1 text-fg-muted hover:border-brand-edge hover:text-fg'}`}
                    >
                      {p === 'all' ? 'All' : PRIORITY_LABEL[p]}
                      <span className="font-mono text-[10.5px] text-fg-subtle">{n}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
          {gaps.missingCompanyDocuments.length === 0 ? (
            <EmptyState title="No missing documents" body="The vault holds everything the current tenders ask for." />
          ) : missing.length === 0 ? (
            <EmptyState title="Nothing at this priority" body="Choose All to see every missing document." />
          ) : (
            <TableWrap>
              <thead className="bg-fill-1">
                <tr>
                  <th className={`${TH} w-[25%]`}>Document</th>
                  <th className={`${TH} w-[150px]`}>Priority</th>
                  <th className={`${TH} w-[35%]`}>Why it is needed</th>
                  <th className={TH}>Asked for by</th>
                </tr>
              </thead>
              <tbody>
                {missing.map((d) => (
                  <Row key={d.document}>
                    <td className={TD_LEAD}>{d.document}</td>
                    <td className={TD}>
                      <Pill tone={PRIORITY_TONE[d.priority]} size="xs" dot className="whitespace-nowrap">
                        {PRIORITY_LABEL[d.priority] ?? d.priority}
                      </Pill>
                      <div className="mt-1 text-[11px] leading-snug text-fg-subtle">{frequencyLabel(d.typicalFrequency)}</div>
                    </td>
                    <td className={`${TD} text-xs leading-relaxed`}>
                      <Clamp text={d.whyNeeded} lines={3} />
                    </td>
                    <td className={`${TD} text-xs`}>
                      <ul className="space-y-1">
                        {d.whichTendersAskForIt.map((raw) => {
                          const a = askedBy(raw)
                          return (
                            <li key={raw} className="break-words leading-snug">
                              {a.tender && <span className="font-semibold text-fg">{a.tender} </span>}
                              <span className="text-fg-subtle">{a.where}</span>
                            </li>
                          )
                        })}
                      </ul>
                    </td>
                  </Row>
                ))}
              </tbody>
            </TableWrap>
          )}
          <div className="mt-4 space-y-3">
            <div className="rounded-xl border border-line-subtle bg-fill-1 p-4">
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-xs font-semibold text-fg">Problems in the documents on file</div>
                <span className="font-mono text-[11px] text-fg-subtle">{gaps.dataQualityIssues.length}</span>
              </div>
              {gaps.dataQualityIssues.length === 0 && <div className="mt-2 text-xs text-fg-subtle">None found.</div>}
              <ul className="mt-2 gap-x-8 text-xs text-fg-muted lg:columns-2">
                {gaps.dataQualityIssues.map((i) => (
                  <li key={i.issue} className="break-inside-avoid pb-2.5">
                    <span className="text-fg">{i.issue}</span>
                    <span className="mt-0.5 block text-fg-subtle">
                      <span className="font-medium text-fg-muted">Fix: </span>
                      {i.fix}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-line-subtle bg-fill-1 p-4">
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-xs font-semibold text-fg">Information not in any document</div>
                <span className="font-mono text-[11px] text-fg-subtle">{gaps.informationNotInAnyDocument.length}</span>
              </div>
              {gaps.informationNotInAnyDocument.length === 0 && <div className="mt-2 text-xs text-fg-subtle">None found.</div>}
              <ul className="mt-2 gap-x-8 text-xs text-fg-muted lg:columns-2">
                {gaps.informationNotInAnyDocument.map((i) => (
                  <li key={i.item} className="break-inside-avoid pb-2.5">
                    <span className="text-fg">{i.item}</span>
                    <span className="mt-0.5 block text-fg-subtle">
                      <span className="font-medium text-fg-muted">Get it from: </span>
                      {i.whereItComesFrom}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="mt-3 rounded-xl border border-line-subtle bg-fill-1 p-4">
            <div className="text-xs font-semibold text-fg">Details the company profile should hold, each with a validity date</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {gaps.structuredProfileNeeded.map((f) => (
                <Pill key={f.field} tone="accent" size="xs" title={`${f.why} Example: ${f.example}`}>
                  {fieldLabel(f.field)}
                </Pill>
              ))}
            </div>
            <div className="mt-4 text-xs font-semibold text-fg">How the vault should be kept</div>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs text-fg-subtle">
              {gaps.recommendedRepositoryModel.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        </Section>
        )}
        </div>
      </SectionProvider>
      </div>
      )}
    </div>
  )
}
