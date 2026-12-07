import { Fragment, type ReactNode } from 'react'
import type { CompanyProfile, MatchingWorkOrder, TenderBundle } from '../data/types'
import { demoNow } from '../lib/clock'
import { fmtDate, fmtInr } from '../lib/format'
import {
  chunk,
  COMPLIANCE_ROWS_PER_PAGE,
  complianceRows,
  INDEX_ROWS_PER_PAGE,
  drawnPages,
  evidenceFor,
  isDataSheet,
  validityDays,
  bytes,
  WORK_ORDERS_PER_PAGE,
  WORK_REGISTER_CATEGORY,
  type PackCtx,
  type PackItem,
  type PageMode,
  attachedPages,
  splitSections,
} from './model'
import { PAGE_H, PAGE_W } from './useScale'
import { previewUrl } from './uploads'
import { pageUrl } from '../api/client'

/** The date printed on letters and the cover: the demo clock's day (frozen in static mode). */
const today = () => fmtDate(demoNow().toISOString())

// ── Shell ──────────────────────────────────────────────────────────────────

function Paper({
  mode,
  scale,
  ctx,
  pageNo,
  total,
  watermark,
  cover,
  children,
}: {
  mode: PageMode
  scale: number
  ctx: PackCtx
  pageNo: number
  total: number
  watermark?: 'DRAFT' | 'PENDING'
  cover?: boolean
  children: ReactNode
}) {
  const ref = ctx.bundle.feed.referenceNo
  const inner = (
    <div className={`tp-page${cover ? ' tp-cover' : ''}`}>
      {!cover && (
        <div className="tp-runner">
          {ctx.company.legalName}
          {/* a long reference stays on its line (the full one is on the cover page and in the title) */}
          <span className="tp-runner-right" title={ref}>
            Bid ref · {ref}
          </span>
        </div>
      )}
      {watermark && mode !== 'word' && (
        <div className={`tp-watermark${watermark === 'PENDING' ? ' is-pending' : ''}`} aria-hidden>
          {watermark}
        </div>
      )}
      {watermark && mode === 'word' && <p className="tp-stamp">{watermark}</p>}
      {children}
      {!cover && (
        <div className="tp-footer">
          {mode === 'word' ? (
            <>
              Technical bid · {ref}
              <span className="tp-footer-right">
                Page {pageNo} of {total}
              </span>
            </>
          ) : (
            // the page number first, so a long reference is cut short beside it rather than pushed under it
            <>
              <span className="tp-footer-right">
                Page {pageNo} of {total}
              </span>
              <span className="tp-footer-left" title={ref}>
                Technical bid · {ref}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  )
  if (mode === 'screen') {
    return (
      <div
        className="overflow-hidden rounded-[3px] shadow-[0_10px_34px_-12px_rgba(0,0,0,0.45)] ring-1 ring-black/5"
        style={{ width: PAGE_W * scale, height: PAGE_H * scale }}
      >
        <div style={{ width: PAGE_W, height: PAGE_H, transform: `scale(${scale})`, transformOrigin: 'top left' }}>{inner}</div>
      </div>
    )
  }
  if (mode === 'word') {
    return (
      <>
        {inner}
        <div className="tp-break" />
      </>
    )
  }
  return inner
}

// ── Building blocks ────────────────────────────────────────────────────────

/** The company letterhead as the submissions print it: logo slot (live mode, when the service has one), name, former-name note, both offices, identifiers. */
function Letterhead({ c, logoUrl }: { c: CompanyProfile; logoUrl?: string }) {
  return (
    <table className="tp-letterhead">
      <tbody>
        <tr>
          {logoUrl && (
            <td className="tp-lh-logo-cell">
              <img className="tp-lh-logo" src={logoUrl} alt="" />
            </td>
          )}
          <td className="tp-lh-main">
            <div className="tp-lh-name">{c.legalName}</div>
            {c.formerName && <div className="tp-lh-former">{c.formerName}</div>}
            <div className="tp-lh-addr">Registered office: {c.registeredOffice}</div>
            <div className="tp-lh-addr">Corporate office: {c.corporateOffice}</div>
          </td>
          <td className="tp-lh-ids">
            CIN {c.cin}
            <br />
            GSTIN {c.gstin}
            <br />
            PAN {c.pan}
          </td>
        </tr>
      </tbody>
    </table>
  )
}

function DocTab({ item, sno }: { item: PackItem; sno: number }) {
  const meta = [item.requiredBy ? `Required by ${item.requiredBy.split(';')[0]}` : '', item.pages > 1 ? `${item.pages} pages` : '']
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="tp-tab">
      <div className="tp-tab-sno tp-clamp1">
        {sno ? `Document ${sno}` : 'Document'}
        {item.format ? ` · ${item.format}` : ''}
      </div>
      <div className="tp-tab-title tp-clamp2">{item.title}</div>
      {meta && <div className="tp-tab-meta tp-clamp1">{meta}</div>}
    </div>
  )
}

function Addressee({ b }: { b: TenderBundle }) {
  return (
    <p className="tp-p">
      To,
      <br />
      The Tender Inviting Authority,
      <br />
      {b.feed.authority}
      <br />
      <span className="tp-muted">Ref: {b.feed.referenceNo}</span>
    </p>
  )
}

function Sign({ c, witnesses }: { c: CompanyProfile; witnesses?: boolean }) {
  const s = c.directors[0]
  return (
    <>
      <table className="tp-sign">
        <tbody>
          <tr>
            <td className="tp-small tp-muted">
              Place: New Delhi
              <br />
              Date: {today()}
            </td>
            <td className="tp-sign-box">
              For {c.legalName}
              <div className="tp-sign-space" />
              <span className="tp-sign-line">
                {s?.name ?? 'Authorised signatory'}
                <br />
                <span className="tp-muted tp-small">{s?.designation ?? ''} · Authorised signatory · Seal</span>
              </span>
            </td>
          </tr>
        </tbody>
      </table>
      {witnesses && (
        <table className="tp-sign">
          <tbody>
            <tr>
              <td>
                <span className="tp-sign-line">Witness 1 · name and address</span>
              </td>
              <td className="tp-sign-box">
                <span className="tp-sign-line">Witness 2 · name and address</span>
              </td>
            </tr>
          </tbody>
        </table>
      )}
    </>
  )
}

const inCr = (lakhs: number | null | undefined) =>
  lakhs === null || lakhs === undefined ? '—' : `₹ ${(lakhs / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr`

function lastThreeFy(c: CompanyProfile) {
  return [...c.financials].sort((a, b) => a.fy.localeCompare(b.fy)).slice(-3)
}

function avgTurnoverCr(c: CompanyProfile): string {
  const fys = lastThreeFy(c)
  const vals = fys.map((f) => f.revenueFromOperationsLakhs).filter((v): v is number => v !== null)
  if (!vals.length) return '—'
  return inCr(vals.reduce((a, b) => a + b, 0) / vals.length)
}

// ── Generated pages ────────────────────────────────────────────────────────

function CoverBody({ ctx }: { ctx: PackCtx }) {
  const { bundle: b, company: c } = ctx
  const docs = ctx.paged.filter((p) => p.item.kind !== 'sys').length
  return (
    <>
      <div className="tp-cover-head">
        {ctx.logoUrl && <img className="tp-lh-logo" src={ctx.logoUrl} alt="" />}
        <div className="tp-cover-company">{c.legalName}</div>
        <div className="tp-cover-addr">{c.corporateOffice}</div>
      </div>
      <div className="tp-cover-body">
        <div className="tp-cover-kicker">Technical bid</div>
        <div className="tp-cover-title">{b.feed.title}</div>
        <div className="tp-cover-label">Tender reference</div>
        <div className="tp-cover-value tp-mono">{b.feed.referenceNo}</div>
        <div className="tp-cover-label">Tender inviting authority</div>
        <div className="tp-cover-value">{b.feed.authority}</div>
        <div className="tp-cover-label">Submitted by</div>
        <div className="tp-cover-value">
          {c.legalName}
          <br />
          <span className="tp-muted tp-small">{c.corporateOffice}</span>
        </div>
        <table className="tp-cover-stats">
          <tbody>
            <tr>
              <td>
                <div className="tp-cover-label">Documents</div>
                <div className="tp-cover-stat">{docs}</div>
              </td>
              <td>
                <div className="tp-cover-label">Pages</div>
                <div className="tp-cover-stat">{ctx.total}</div>
              </td>
              <td>
                <div className="tp-cover-label">Submitted on</div>
                <div className="tp-cover-stat" style={{ fontSize: 18, paddingTop: 7 }}>
                  {today()}
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  )
}

function LetterBody({ ctx, item, sno }: { ctx: PackCtx; item: PackItem; sno: number }) {
  const { bundle: b, company: c } = ctx
  const validity = validityDays(b.report.snapshot.bidValidityDays?.value)
  const emd = b.report.snapshot.emd?.value ?? ''
  const emdFree = !emd || /not (required|applicable)|^nil|no emd/i.test(emd)
  const emdAmount = emd.match(/(?:INR|Rs\.?|₹)\s*[\d,]+(?:\/-)?/i)?.[0]
  return (
    <>
      <Letterhead c={c} logoUrl={ctx.logoUrl} />
      <DocTab item={item} sno={sno} />
      <p className="tp-p tp-right tp-small tp-muted">Date: {today()}</p>
      <Addressee b={b} />
      <p className="tp-p tp-strong">Subject: Submission of technical bid — {b.feed.title}</p>
      <p className="tp-p">Dear Sir / Madam,</p>
      <p className="tp-p">
        With reference to the above tender, we submit our technical bid comprising the documents listed in the enclosed index.
        Having examined the tender document, its annexures and corrigenda, we offer to undertake the services on the terms and
        conditions stated therein.
      </p>
      <p className="tp-p">
        Our bid is unconditional and shall remain valid for {validity ?? 'the period specified in the tender'} from the last date of
        submission. We confirm that we have not colluded with any other bidder, and that all information furnished in this bid is
        true and correct.
      </p>
      <p className="tp-p">
        {emdFree
          ? 'No Earnest Money Deposit is applicable to this tender.'
          : `The Earnest Money Deposit${emdAmount ? ` of ${emdAmount}` : ''} has been furnished in the form and manner prescribed in the tender.`}
      </p>
      <p className="tp-p">
        {c.directors[0]?.name}, {c.directors[0]?.designation}, is authorised to sign this bid and to correspond with you on our
        behalf.
      </p>
      <p className="tp-p">Yours faithfully,</p>
      <Sign c={c} />
    </>
  )
}

function IndexBody({ ctx, item, sno, part, parts }: { ctx: PackCtx; item: PackItem; sno: number; part: number; parts: number }) {
  const rows = chunk(
    ctx.paged.filter((p) => p.item.sys !== 'cover'),
    INDEX_ROWS_PER_PAGE,
  )[part] ?? []
  return (
    <>
      {part === 0 ? <DocTab item={item} sno={sno} /> : <p className="tp-h2">Index · continued ({part + 1} of {parts})</p>}
      <table className="tp-table">
        <thead>
          <tr>
            <th style={{ width: 44 }}>S.No</th>
            <th>Document</th>
            <th style={{ width: 150 }}>Format</th>
            <th style={{ width: 74 }} className="tp-right">
              Pages
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.item.key}>
              <td className="tp-mono">{p.sno}</td>
              <td>
                <span className="tp-clamp1">{p.item.title}</span>
              </td>
              <td className="tp-muted">
                <span className="tp-clamp1">{p.item.format ?? '—'}</span>
              </td>
              <td className="tp-right tp-mono">{p.start === p.end ? p.start : `${p.start}–${p.end}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

function ComplianceBody({ ctx, item, sno, part, parts }: { ctx: PackCtx; item: PackItem; sno: number; part: number; parts: number }) {
  const all = complianceRows(ctx.bundle)
  const rows = chunk(all, COMPLIANCE_ROWS_PER_PAGE)[part] ?? []
  const offset = part * COMPLIANCE_ROWS_PER_PAGE
  const pending = all.some((r) => r.status === 'Needs Verification')
  return (
    <>
      {part === 0 ? <DocTab item={item} sno={sno} /> : <p className="tp-h2">Compliance sheet · continued ({part + 1} of {parts})</p>}
      <table className="tp-table">
        <thead>
          <tr>
            <th style={{ width: 38 }}>S.No</th>
            <th>Requirement</th>
            <th style={{ width: 112 }}>Clause</th>
            <th style={{ width: 62 }}>Complies</th>
            <th style={{ width: 150 }}>Document · page</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const ev = evidenceFor(r, ctx.paged)
            return (
              <tr key={r.requirement + r.pageClause}>
                <td className="tp-mono">{offset + i + 1}</td>
                <td>
                  <span className="tp-clamp2">{r.requirement}</span>
                </td>
                <td className="tp-small tp-muted">
                  <span className="tp-clamp2">{r.pageClause.split(';')[0]}</span>
                </td>
                <td>
                  {r.status === 'Compliant' ? (
                    <span className="tp-yes">Yes</span>
                  ) : r.status === 'Non-Compliant' ? (
                    <span className="tp-no">No</span>
                  ) : (
                    <span className="tp-warn">Yes ¹</span>
                  )}
                </td>
                <td className="tp-small">
                  {ev ? (
                    <span className="tp-clamp2">
                      Doc {ev.sno} · p. {ev.start}
                    </span>
                  ) : (
                    <span className="tp-muted">—</span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {pending && part === parts - 1 && <p className="tp-small tp-muted">¹ Supporting proof is being finalised before submission.</p>}
    </>
  )
}

/** Rows (requirement rows and job rows together) the past-work preview page holds before it says how many more follow. */
const PAST_WORK_PREVIEW_ROWS = 12

/**
 * Live mode, before the file is made: the past-work section's summary table from the picks this
 * browser knows (print-safe lines only). The file HIVE makes sets the full table with page numbers
 * and encloses each job's work order and certificate after it.
 */
function PastWorkBody({ ctx, item, sno }: { ctx: PackCtx; item: PackItem; sno: number }) {
  const work = ctx.pastWork
  const byId = new Map((work?.jobs ?? []).map((j, i) => [j.jobId, { job: j, n: i + 1 }]))
  const rows: ReactNode[] = []
  let shown = 0
  const listed = new Set<string>()
  for (const [g, group] of (work?.groups ?? []).entries()) {
    if (rows.length >= PAST_WORK_PREVIEW_ROWS) break
    rows.push(
      <tr key={`g${g}`}>
        <td colSpan={6} className="tp-strong" style={{ background: '#ececec' }}>
          <span className="tp-clamp2">
            {group.requirement}
            {group.clause ? ` (${group.clause})` : ''}
          </span>
        </td>
      </tr>,
    )
    for (const id of group.jobIds) {
      const hit = byId.get(id)
      if (!hit || rows.length >= PAST_WORK_PREVIEW_ROWS) continue
      const { job: j, n } = hit
      if (!listed.has(id)) shown += 1
      listed.add(id)
      rows.push(
        <tr key={`g${g}:${id}`}>
          <td className="tp-mono">{n}</td>
          <td>
            <span className="tp-clamp2">{j.client}</span>
          </td>
          <td>
            <span className="tp-clamp2">{j.title}</span>
          </td>
          <td className="tp-small">
            <span className="tp-clamp2">{j.orderRef || '-'}</span>
          </td>
          <td className="tp-small">
            <span className="tp-clamp2">{j.value || 'As per work order'}</span>
          </td>
          <td className="tp-small">
            <span className="tp-clamp2">{j.certificate || '-'}</span>
          </td>
        </tr>,
      )
    }
  }
  const more = (work?.jobs.length ?? 0) - shown
  return (
    <>
      <DocTab item={item} sno={sno} />
      <p className="tp-p tp-strong">Experience: summary of work orders enclosed</p>
      <table className="tp-table">
        <thead>
          <tr>
            <th style={{ width: 34 }}>S. No.</th>
            <th style={{ width: 110 }}>Client</th>
            <th>Nature of work</th>
            <th style={{ width: 120 }}>Work order no. and date</th>
            <th style={{ width: 100 }}>Value</th>
            <th style={{ width: 100 }}>Completion certificate</th>
          </tr>
        </thead>
        <tbody>{rows}</tbody>
      </table>
      {more > 0 && (
        <p className="tp-small tp-muted">
          and {more} more work order{more > 1 ? 's' : ''}
        </p>
      )}
      <p className="tp-note">The work orders and completion certificates of these jobs follow this table, in the same order, in the file HIVE makes.</p>
    </>
  )
}

/** People the team preview page lists before it says how many more follow. */
const TEAM_PREVIEW_ROWS = 14

/**
 * Live mode, before the file is made: the team section's team table from the people this browser
 * knows are picked (print-fit lines only), drawn only when that team is passed. The file HIVE makes
 * adds each CV's page number and puts every person's CV, in the company's key-personnel form, and
 * their certificates after the table.
 */
function TeamBody({ ctx, item, sno }: { ctx: PackCtx; item: PackItem; sno: number }) {
  const members = ctx.team?.members
  if (!members) return <DocTab item={item} sno={sno} />
  const more = members.length - TEAM_PREVIEW_ROWS
  return (
    <>
      <DocTab item={item} sno={sno} />
      <p className="tp-p tp-strong">Proposed team details</p>
      <table className="tp-table">
        <thead>
          <tr>
            <th style={{ width: 34 }}>S. No.</th>
            <th style={{ width: 112 }}>Name</th>
            <th>Proposed position</th>
            <th style={{ width: 110 }}>Current designation</th>
            <th style={{ width: 110 }}>Qualification</th>
            <th style={{ width: 70 }}>Experience (years)</th>
          </tr>
        </thead>
        <tbody>
          {members.slice(0, TEAM_PREVIEW_ROWS).map((m, i) => (
            <tr key={m.personId}>
              <td className="tp-mono">{i + 1}</td>
              <td>
                <span className="tp-clamp2">{m.name}</span>
              </td>
              <td>
                <span className="tp-clamp2">{m.position}</span>
              </td>
              <td className="tp-small">
                <span className="tp-clamp2">{m.designation || '-'}</span>
              </td>
              <td className="tp-small">
                <span className="tp-clamp2">{m.qualification || '-'}</span>
              </td>
              <td className="tp-small">{m.years || '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {more > 0 && (
        <p className="tp-small tp-muted">
          and {more} more {more > 1 ? 'people' : 'person'}
        </p>
      )}
      <p className="tp-note">Each person's CV, in the company's key-personnel form, and their certificates follow this table, in the same order, in the file HIVE makes.</p>
    </>
  )
}

// ── Document templates (Kieth drafts) ──────────────────────────────────────

function BidderDetails({ ctx, item, sno }: { ctx: PackCtx; item: PackItem; sno: number }) {
  const { company: c } = ctx
  const latest = [...c.financials].sort((a, b) => b.fy.localeCompare(a.fy))[0]
  const rows: [string, string][] = [
    ['Name of the bidder', c.legalName],
    ['Constitution', c.constitution],
    ['Date of incorporation', fmtDate(c.incorporationDate)],
    ['Corporate Identity Number', c.cin],
    ['Registered office', c.registeredOffice],
    ['Corporate office', c.corporateOffice],
    ['PAN', c.pan],
    ['GSTIN', c.gstin],
    ['Years in operation', c.yearsInOperation],
    ['Average annual turnover (last 3 FYs)', avgTurnoverCr(c)],
    [`Net worth (FY ${latest?.fy ?? ''})`, inCr(latest?.netWorthLakhs)],
    ['Authorised signatory', `${c.directors[0]?.name ?? ''}, ${c.directors[0]?.designation ?? ''}`],
  ]
  return (
    <>
      <Letterhead c={c} logoUrl={ctx.logoUrl} />
      <DocTab item={item} sno={sno} />
      <table className="tp-kv">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td>{k}</td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Sign c={c} />
    </>
  )
}

function Authority({ ctx, item, sno }: { ctx: PackCtx; item: PackItem; sno: number }) {
  const { bundle: b, company: c } = ctx
  const s = c.directors[0]
  const poa = /power of attorney/i.test(item.title)
  return (
    <>
      {!poa && <Letterhead c={c} logoUrl={ctx.logoUrl} />}
      <DocTab item={item} sno={sno} />
      {poa ? (
        <>
          <p className="tp-p tp-center tp-strong">POWER OF ATTORNEY</p>
          <p className="tp-p">
            Know all men by these presents that we, {c.legalName}, a company incorporated under the Companies Act, having its
            corporate office at {c.corporateOffice}, do hereby constitute, nominate and appoint {s?.name}, {s?.designation} of the
            company, as our true and lawful attorney to sign and submit our bid for {b.feed.title} ({b.feed.referenceNo}) issued by{' '}
            {b.feed.authority}.
          </p>
          <p className="tp-p">
            The attorney is authorised to sign all documents, declarations and agreements in connection with the said tender, to
            attend meetings and presentations, and to represent the company in all matters relating to it. We undertake to ratify all
            acts lawfully done by the attorney under this power.
          </p>
        </>
      ) : (
        <>
          <p className="tp-p tp-center tp-strong">CERTIFIED TRUE COPY OF THE RESOLUTION OF THE BOARD OF DIRECTORS</p>
          <p className="tp-p">
            <span className="tp-strong">RESOLVED THAT</span> {s?.name}, {s?.designation} (DIN {s?.din}), be and is hereby authorised to
            sign and submit the bid of the company for {b.feed.title} ({b.feed.referenceNo}) issued by {b.feed.authority}, together with
            all documents, declarations and agreements in connection therewith.
          </p>
          <p className="tp-p">
            <span className="tp-strong">RESOLVED FURTHER THAT</span> the said authorised signatory be and is hereby empowered to do all
            such acts, deeds and things as may be necessary to give effect to this resolution.
          </p>
          <p className="tp-p tp-small tp-muted">Certified true copy · Company Secretary</p>
        </>
      )}
      <Sign c={c} witnesses={poa} />
      {/stamp/i.test(item.format ?? '') && <p className="tp-note">To be executed on Rs 100 non-judicial stamp paper and notarised.</p>}
    </>
  )
}

function DataSheet({ ctx, item, sno, part, parts }: { ctx: PackCtx; item: PackItem; sno: number; part: number; parts: number }) {
  const wos: MatchingWorkOrder[] = chunk(ctx.bundle.assessment.experienceMatch.matchingWorkOrders, WORK_ORDERS_PER_PAGE)[part] ?? []
  const offset = part * WORK_ORDERS_PER_PAGE
  return (
    <>
      {part === 0 ? <DocTab item={item} sno={sno} /> : <p className="tp-h2">Project data sheet · continued ({part + 1} of {parts})</p>}
      <table className="tp-table">
        <thead>
          <tr>
            <th style={{ width: 34 }}>#</th>
            <th style={{ width: 150 }}>Client</th>
            <th>Work</th>
            <th style={{ width: 80 }} className="tp-right">
              Value
            </th>
            <th style={{ width: 80 }}>Order date</th>
          </tr>
        </thead>
        <tbody>
          {wos.map((w, i) => (
            <tr key={w.client + w.date + i}>
              <td className="tp-mono">{offset + i + 1}</td>
              <td>
                <span className="tp-clamp2">{w.client}</span>
              </td>
              <td>
                <span className="tp-clamp2">{w.description}</span>
                <span className="tp-clamp2 tp-small tp-muted">{w.whyItCounts}</span>
              </td>
              <td className="tp-right tp-mono">{fmtInr(w.amountInr)}</td>
              <td className="tp-small">{fmtDate(w.date)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {part === parts - 1 && <p className="tp-note">Work orders and completion certificates for each project follow this sheet in the same order.</p>}
      {part === parts - 1 && <Sign c={ctx.company} />}
    </>
  )
}

function CaCertificate({ ctx, item, sno }: { ctx: PackCtx; item: PackItem; sno: number }) {
  const { company: c } = ctx
  const fys = lastThreeFy(c)
  const a = c.auditor
  return (
    <>
      <DocTab item={item} sno={sno} />
      <p className="tp-p tp-center tp-strong">CERTIFICATE OF ANNUAL TURNOVER AND NET WORTH</p>
      <p className="tp-p">
        This is to certify that the annual turnover and net worth of {c.legalName} (CIN {c.cin}), as per its audited financial
        statements, are as follows:
      </p>
      <table className="tp-table">
        <thead>
          <tr>
            <th>Financial year</th>
            <th className="tp-right">Turnover</th>
            <th className="tp-right">Profit before tax</th>
            <th className="tp-right">Net worth</th>
          </tr>
        </thead>
        <tbody>
          {fys.map((f) => (
            <tr key={f.fy}>
              <td>FY {f.fy}</td>
              <td className="tp-right tp-mono">{inCr(f.revenueFromOperationsLakhs)}</td>
              <td className="tp-right tp-mono">{inCr(f.profitBeforeTaxLakhs)}</td>
              <td className="tp-right tp-mono">{inCr(f.netWorthLakhs)}</td>
            </tr>
          ))}
          <tr>
            <td className="tp-strong">Average (3 years)</td>
            <td className="tp-right tp-mono tp-strong">{avgTurnoverCr(c)}</td>
            <td />
            <td />
          </tr>
        </tbody>
      </table>
      <table className="tp-sign">
        <tbody>
          <tr>
            <td className="tp-small tp-muted">
              Place: {a.place}
              <br />
              Date: ____________
              <br />
              UDIN: ____________
            </td>
            <td className="tp-sign-box">
              For {a.firm.split(' (')[0].split(',')[0]}, Chartered Accountants
              <br />
              <span className="tp-small tp-muted">FRN {a.frn}</span>
              <div className="tp-sign-space" />
              <span className="tp-sign-line">
                {a.partner}
                <br />
                <span className="tp-muted tp-small">Partner · M. No. {a.membershipNo}</span>
              </span>
            </td>
          </tr>
        </tbody>
      </table>
      <p className="tp-note">To be issued on the statutory auditor's letterhead with a UDIN.</p>
    </>
  )
}

const DECLARATIONS: [RegExp, (b: TenderBundle) => string][] = [
  [/emd|bid security/i, (b) => `we accept that if we withdraw or modify our bid during its validity, or fail to sign the contract after award, we may be suspended from bidding with ${b.feed.authority} for the period stated in the tender`],
  [/blacklist|debar|transgression/i, () => 'we have not been blacklisted, debarred, suspended or de-registered by any Central or State Government department, PSU, bank or autonomous body, and no such proceeding is pending against us as on the date of this bid'],
  [/integrity/i, () => 'we shall abide by the Integrity Pact, shall not offer or accept any bribe, gift or advantage, and shall not collude with any other bidder in connection with this tender'],
  [/land-border|land border/i, () => 'we are not from a country sharing a land border with India, or are registered with the competent authority as required under Rule 144(xi) of the General Financial Rules, 2017'],
  [/local content/i, () => 'the services offered meet the local content requirement for a Class-I local supplier under the Public Procurement (Make in India) Order, 2017'],
  [/conflict/i, (b) => `we have no conflict of interest with ${b.feed.authority} or any of its officials in relation to this tender, and shall disclose any such interest that arises`],
  [/ex-employee/i, (b) => `we do not employ any former employee of ${b.feed.authority} in a position connected with this bid`],
  [/agent|intermediar|foreign principal/i, () => 'we have not engaged any agent, intermediary or foreign principal in connection with this tender, and have made no payment to any such party'],
  [/non-disclosure/i, () => 'we shall keep all information received in connection with this tender and any resulting contract strictly confidential, and use it only for the purposes of the contract'],
  [/indemnity/i, (b) => `we shall indemnify and keep indemnified ${b.feed.authority} against all claims, losses and damages arising from our services under this tender`],
]

function Declaration({ ctx, item, sno }: { ctx: PackCtx; item: PackItem; sno: number }) {
  const { bundle: b, company: c } = ctx
  const hit = DECLARATIONS.find(([re]) => re.test(item.title))
  const body = hit ? hit[1](b) : `the information and documents furnished under "${item.title}" are true and correct`
  const stamp = /stamp|affidavit|non-disclosure|indemnity|pact/i.test(`${item.title} ${item.format ?? ''}`)
  return (
    <>
      <Letterhead c={c} logoUrl={ctx.logoUrl} />
      <DocTab item={item} sno={sno} />
      <Addressee b={b} />
      <p className="tp-p">
        We, {c.legalName}, having our corporate office at {c.corporateOffice}, hereby declare that {body}.
      </p>
      <p className="tp-p">
        We understand that any false statement in this declaration may lead to the rejection of our bid and to such further action
        as is provided in the tender.
      </p>
      <Sign c={c} witnesses={/pact|non-disclosure|indemnity/i.test(item.title)} />
      {stamp && <p className="tp-note">To be executed on Rs 100 non-judicial stamp paper{/affidavit/i.test(item.title) ? ' and notarised' : ''}.</p>}
    </>
  )
}

function Manpower({ ctx, item, sno }: { ctx: PackCtx; item: PackItem; sno: number }) {
  const { company: c } = ctx
  const teams = (c.manpower.claims.find((l) => /Client Servicing \d+/.test(l)) ?? '')
    .split('·')
    .map((t) => t.trim().match(/^(.*?)\s+(\d+)$/))
    .filter((m): m is RegExpMatchArray => Boolean(m))
  return (
    <>
      <Letterhead c={c} logoUrl={ctx.logoUrl} />
      <DocTab item={item} sno={sno} />
      <p className="tp-h2">Manpower strength · {c.manpower.inHouseProfessionals}</p>
      {teams.length > 0 && (
        <table className="tp-table">
          <tbody>
            {chunk(teams, 2).map((pair) => (
              <tr key={pair[0][1]}>
                {pair.map((m) => (
                  <Fragment key={m[1]}>
                    <td>{m[1]}</td>
                    <td className="tp-right tp-mono" style={{ width: 60 }}>
                      {m[2]}
                    </td>
                  </Fragment>
                ))}
                {pair.length === 1 && (
                  <>
                    <td />
                    <td />
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="tp-h2">Key people</p>
      <table className="tp-table">
        <thead>
          <tr>
            <th style={{ width: 150 }}>Name</th>
            <th style={{ width: 170 }}>Designation</th>
            <th>Qualification</th>
            <th className="tp-right" style={{ width: 70 }}>
              Years
            </th>
          </tr>
        </thead>
        <tbody>
          {c.keyPeople.slice(0, 6).map((p) => (
            <tr key={p.name}>
              <td>
                <span className="tp-clamp1">{p.name}</span>
              </td>
              <td>
                <span className="tp-clamp1">{p.designation}</span>
              </td>
              <td className="tp-small">
                <span className="tp-clamp1">{p.qualification}</span>
              </td>
              <td className="tp-right tp-mono">{p.experienceYears}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Sign c={c} />
    </>
  )
}

function Offices({ ctx, item, sno }: { ctx: PackCtx; item: PackItem; sno: number }) {
  const { company: c } = ctx
  return (
    <>
      <Letterhead c={c} logoUrl={ctx.logoUrl} />
      <DocTab item={item} sno={sno} />
      <table className="tp-table">
        <thead>
          <tr>
            <th style={{ width: 130 }}>Office</th>
            <th>Address</th>
            <th style={{ width: 170 }}>Proof enclosed</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Corporate office · New Delhi</td>
            <td>{c.corporateOffice}</td>
            <td>GST registration certificate (Form REG-06)</td>
          </tr>
          <tr>
            <td>Registered office · Kolkata</td>
            <td>{c.registeredOffice}</td>
            <td>Certificate of Incorporation</td>
          </tr>
        </tbody>
      </table>
      <Sign c={c} />
    </>
  )
}

function Outline({ ctx, item, sno }: { ctx: PackCtx; item: PackItem; sno: number }) {
  const { company: c } = ctx
  return (
    <>
      <Letterhead c={c} logoUrl={ctx.logoUrl} />
      <DocTab item={item} sno={sno} />
      <p className="tp-h2">Prepared by {item.owner}</p>
      {item.note && <p className="tp-p">{item.note}</p>}
      <Sign c={c} />
    </>
  )
}

// ── Vault documents (copies of originals) ──────────────────────────────────

function OriginalStrip({ item }: { item: PackItem }) {
  if (!item.repo) return null
  return (
    <p className="tp-small tp-muted" style={{ margin: '0 0 12px' }}>
      Copy of original · {item.repo.file} · {item.repo.pages} page{item.repo.pages > 1 ? 's' : ''}
    </p>
  )
}

function VaultCopy({ ctx, item, sno }: { ctx: PackCtx; item: PackItem; sno: number }) {
  const { company: c } = ctx
  const id = item.repo?.id ?? ''
  if (id === 'pan-card') {
    return (
      <>
        <DocTab item={item} sno={sno} />
        <OriginalStrip item={item} />
        <div className="tp-pan">
          <div className="tp-pan-head">INCOME TAX DEPARTMENT · GOVT. OF INDIA</div>
          <div className="tp-small">Permanent Account Number Card</div>
          <div className="tp-pan-num">{c.pan}</div>
          <div className="tp-strong">{c.legalName.toUpperCase()}</div>
          <div className="tp-small">Date of incorporation · {fmtDate(c.incorporationDate)}</div>
        </div>
        <p className="tp-center">
          <span className="tp-stamp">Self-attested copy</span>
        </p>
      </>
    )
  }
  if (id.startsWith('gst-')) {
    const rows: [string, string][] = [
      ['Registration Number', c.gstin],
      ['Legal Name', c.legalName.toUpperCase()],
      ['Trade Name', c.legalName.toUpperCase()],
      ['Constitution of Business', 'Public Limited Company'],
      ['Address of Principal Place of Business', c.corporateOffice],
      ['Period of Validity', `From ${fmtDate(c.gstRegistrationDate)} · To Not Applicable`],
      ['Type of Registration', 'Regular'],
      ['Date of issue of Certificate', fmtDate(c.gstCertificateIssuedOn)],
    ]
    return (
      <>
        <DocTab item={item} sno={sno} />
        <OriginalStrip item={item} />
        <div className="tp-gst-head">
          <div className="tp-gst-gov">Government of India</div>
          <div className="tp-gst-form">Form GST REG-06 · Registration Certificate</div>
        </div>
        <table className="tp-kv">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k}>
                <td>{k}</td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="tp-center">
          <span className="tp-stamp">Self-attested copy</span>
        </p>
      </>
    )
  }
  if (id.startsWith('certificate-of-incorporation')) {
    const oldName = c.formerName.match(/incorporated as ([^;]+)/i)?.[1]?.trim() ?? c.legalName
    return (
      <>
        <DocTab item={item} sno={sno} />
        <OriginalStrip item={item} />
        <div className="tp-cert">
          <div className="tp-cert-title">Certificate of Incorporation</div>
          <div className="tp-cert-sub">Registrar of Companies · West Bengal</div>
          <div className="tp-cert-body">
            <p className="tp-p">
              This certifies that <span className="tp-strong">{oldName.toUpperCase()}</span> was incorporated on{' '}
              {fmtDate(c.incorporationDate)} under the Companies Act, 1956, and that the company is limited by shares.
            </p>
            <p className="tp-p">
              Corporate Identity Number: <span className="tp-mono">{c.cin.replace('PLC', 'PTC')}</span>
            </p>
          </div>
        </div>
        <p className="tp-h2">Also in this file</p>
        <ul className="tp-ul">
          <li>Fresh certificate on change of name to Expression 360 Services India Private Limited (2019)</li>
          <li>Certificate on conversion to a public limited company · CIN {c.cin} (2024)</li>
          <li>Memorandum and Articles of Association</li>
        </ul>
      </>
    )
  }
  if (id.startsWith('turnover-certificate')) {
    const fys = lastThreeFy(c)
    return (
      <>
        <DocTab item={item} sno={sno} />
        <OriginalStrip item={item} />
        <p className="tp-p tp-center tp-strong">CERTIFICATE OF ANNUAL TURNOVER</p>
        <p className="tp-p tp-center tp-small tp-muted">{c.auditor.firm.split(' (')[0]}</p>
        <table className="tp-table">
          <thead>
            <tr>
              <th>Financial year</th>
              <th className="tp-right">Turnover</th>
              <th className="tp-right">Profit before tax</th>
              <th className="tp-right">Net worth</th>
            </tr>
          </thead>
          <tbody>
            {fys.map((f) => (
              <tr key={f.fy}>
                <td>FY {f.fy}</td>
                <td className="tp-right tp-mono">{inCr(f.revenueFromOperationsLakhs)}</td>
                <td className="tp-right tp-mono">{inCr(f.profitBeforeTaxLakhs)}</td>
                <td className="tp-right tp-mono">{inCr(f.netWorthLakhs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="tp-h2">Also in this file</p>
        <ul className="tp-ul">
          <li>Audited financial statements, FY 2022-23 to FY 2025-26</li>
          <li>Income tax return acknowledgements, AY 2023-24 to AY 2025-26</li>
        </ul>
      </>
    )
  }
  if (id.startsWith('manpower')) return <Manpower ctx={ctx} item={item} sno={sno} />
  const category = WORK_REGISTER_CATEGORY[id]
  if (category) {
    const cat = ctx.experience.categories.find((x) => x.category === category)
    const wos = (cat?.workOrders ?? []).slice(0, 11)
    return (
      <>
        <DocTab item={item} sno={sno} />
        <OriginalStrip item={item} />
        <p className="tp-p tp-strong">
          Work details · {category} <span className="tp-muted">· {cat?.aggregates.count ?? 0} work orders</span>
        </p>
        <table className="tp-table">
          <thead>
            <tr>
              <th style={{ width: 30 }}>#</th>
              <th style={{ width: 150 }}>Client</th>
              <th>Description of work</th>
              <th style={{ width: 80 }} className="tp-right">
                Amount
              </th>
              <th style={{ width: 74 }}>Date</th>
            </tr>
          </thead>
          <tbody>
            {wos.map((w) => (
              <tr key={w.sno}>
                <td className="tp-mono">{w.sno}</td>
                <td>
                  <span className="tp-clamp2">{w.clientShort || w.client}</span>
                </td>
                <td>
                  <span className="tp-clamp2">{w.description}</span>
                </td>
                <td className="tp-right tp-mono">{fmtInr(w.amountInr)}</td>
                <td className="tp-small">{fmtDate(w.date)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </>
    )
  }
  return <Outline ctx={ctx} item={item} sno={sno} />
}

// ── Pending and attached ───────────────────────────────────────────────────

function Pending({ item, sno }: { item: PackItem; sno: number }) {
  return (
    <>
      <DocTab item={item} sno={sno} />
      <div className="tp-pending">
        <div className="tp-pending-title">Pending document</div>
        <p className="tp-p tp-muted" style={{ marginTop: 6 }}>
          This page is replaced by the document once it is attached in HIVE.
        </p>
        <p className="tp-p">
          <span className="tp-strong">Owner:</span> {item.owner}
        </p>
        {item.note && <p className="tp-p tp-small">{item.note}</p>}
      </div>
    </>
  )
}

function Attached({ item, sno, mode, part, parts }: { item: PackItem; sno: number; mode: PageMode; part: number; parts: number }) {
  const u = item.upload
  const url = u ? previewUrl(u) : undefined
  const isImage = !!u && u.type.startsWith('image/')
  const isPdf = !!u && u.type === 'application/pdf'
  const stored = attachedPages(u)
  if (u?.documentId && stored > 0) {
    // Live mode: the service holds the file; the pack embeds its pages after this divider sheet.
    if (part === 0)
      return (
        <>
          <DocTab item={item} sno={sno} />
          <p className="tp-small tp-muted" style={{ margin: '0 0 12px' }}>
            {u.name}
            {u.size ? ` · ${bytes(u.size)}` : ''} · {stored} page{stored > 1 ? 's' : ''} follow{stored > 1 ? '' : 's'} this sheet
          </p>
        </>
      )
    return <img src={pageUrl(u.documentId, part)} alt={`${u.name} · page ${part} of ${parts - 1}`} className="tp-attach-page" />
  }
  return (
    <>
      <DocTab item={item} sno={sno} />
      {url && isImage && mode !== 'word' ? (
        <img src={url} alt={u?.name} className="tp-attach-img" />
      ) : url && isPdf && mode === 'screen' ? (
        <object data={url} type="application/pdf" className="tp-attach-obj" aria-label={u?.name}>
          <p className="tp-p">{u?.name}</p>
        </object>
      ) : (
        <div className="tp-pending">
          <div className="tp-pending-title">Insert the attached file here</div>
          <p className="tp-p" style={{ marginTop: 8 }}>
            {u?.name ?? 'Attached file'}
            {u ? ` · ${bytes(u.size)}` : ''}
          </p>
          <p className="tp-p tp-small tp-muted">
            {mode === 'screen'
              ? 'The file was attached earlier in this session; attach it again to preview it here.'
              : 'This file is not embedded in the printed or exported pack. Insert its pages after this sheet before submission.'}
          </p>
        </div>
      )}
    </>
  )
}

// ── Router ─────────────────────────────────────────────────────────────────

/**
 * An authored document (`DraftDocument`): the same DOM as the service's draft.html.j2, the
 * sections split across the item's pages by the shared line estimate (`splitSections`).
 */
function DraftBody({ ctx, item, sno, part, parts }: { ctx: PackCtx; item: PackItem; sno: number; part: number; parts: number }) {
  const { bundle: b, company: c } = ctx
  const d = item.draft!.content
  const pages = splitSections(d.sections, Math.max(1, parts))
  const sections = pages[part] ?? []
  const last = part === parts - 1
  return (
    <>
      {part === 0 ? (
        <>
          {d.onLetterhead && <Letterhead c={c} logoUrl={ctx.logoUrl} />}
          <DocTab item={item} sno={sno} />
          {(d.annexure || d.title !== item.title) && (
            <p className="tp-h1 tp-draft-title">
              {d.annexure}
              {d.annexure && d.title ? ' · ' : ''}
              {d.title}
            </p>
          )}
          {d.addressee && (
            <p className="tp-p">
              To,
              <br />
              {d.addressee}
              <br />
              <span className="tp-muted">Ref: {b.feed.referenceNo}</span>
            </p>
          )}
          {d.subject && <p className="tp-p tp-strong">Subject: {d.subject}</p>}
        </>
      ) : (
        <p className="tp-h2">
          {d.title} · continued ({part + 1} of {parts})
        </p>
      )}
      {sections.map((s, i) => (
        <Fragment key={i}>
          {s.heading && <p className="tp-h2">{s.heading}</p>}
          {s.paragraphs.map((para, j) => (
            <p key={j} className="tp-p">
              {para}
            </p>
          ))}
          {s.numbered.length > 0 && (
            <ol className="tp-ol">
              {s.numbered.map((cl, j) => (
                <li key={j}>{cl}</li>
              ))}
            </ol>
          )}
          {s.fields.length > 0 && (
            <table className="tp-kv">
              <tbody>
                {s.fields.map((f, j) => (
                  <tr key={j}>
                    <td>{f.label}</td>
                    <td>{f.value ? f.value : <span className="tp-blank">to be filled</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {s.table && (
            <>
              {s.table.caption && <p className="tp-small tp-muted">{s.table.caption}</p>}
              <table className="tp-table">
                <thead>
                  <tr>
                    {s.table.columns.map((col, j) => (
                      <th key={j}>{col}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {s.table.rows.length ? (
                    s.table.rows.map((r, j) => (
                      <tr key={j}>
                        {r.map((cell, k) => (
                          <td key={k}>{cell}</td>
                        ))}
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={s.table.columns.length} className="tp-muted">
                        To be filled
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </>
          )}
        </Fragment>
      ))}
      {last && d.signatory && <Sign c={c} witnesses={d.witnesses} />}
      {last && (d.stampPaper || d.notarised) && (
        <p className="tp-note">To be executed on non-judicial stamp paper{d.notarised ? ' and notarised' : ''}; the original goes with the physical submission.</p>
      )}
      {last && d.missing.length > 0 && <p className="tp-note">Blanks to fill before submission: {d.missing.join('; ')}</p>}
    </>
  )
}

function body(item: PackItem, ctx: PackCtx, sno: number, part: number, parts: number, mode: PageMode): ReactNode {
  if (item.sys === 'cover') return <CoverBody ctx={ctx} />
  if (item.sys === 'letter') return <LetterBody ctx={ctx} item={item} sno={sno} />
  if (item.sys === 'index') return <IndexBody ctx={ctx} item={item} sno={sno} part={part} parts={parts} />
  if (item.sys === 'compliance') return <ComplianceBody ctx={ctx} item={item} sno={sno} part={part} parts={parts} />
  if (item.sys === 'pastwork') return <PastWorkBody ctx={ctx} item={item} sno={sno} />
  if (item.sys === 'team') return <TeamBody ctx={ctx} item={item} sno={sno} />
  if (item.status === 'missing') return <Pending item={item} sno={sno} />
  if (item.status === 'attached') return <Attached item={item} sno={sno} mode={mode} part={part} parts={parts} />
  if (item.draft && (item.status === 'draft' || item.status === 'approved')) return <DraftBody ctx={ctx} item={item} sno={sno} part={part} parts={parts} />
  if (item.repo) return <VaultCopy ctx={ctx} item={item} sno={sno} />
  const t = item.title
  if (item.row && isDataSheet(item.row)) return <DataSheet ctx={ctx} item={item} sno={sno} part={part} parts={parts} />
  if (/details of (the )?bidder|responding firm|agency particulars/i.test(t)) return <BidderDetails ctx={ctx} item={item} sno={sno} />
  if (/power of attorney|board resolution|letter of authori[sz]ation|moa, aoa/i.test(t)) return <Authority ctx={ctx} item={item} sno={sno} />
  if (/ca (annual )?turnover|ca certificate|net worth certificate|turnover statement|bidder turnover/i.test(t))
    return <CaCertificate ctx={ctx} item={item} sno={sno} />
  if (/manpower|hr\/|resumes|key resources|company profile/i.test(t)) return <Manpower ctx={ctx} item={item} sno={sno} />
  if (/office|locations|states where/i.test(t)) return <Offices ctx={ctx} item={item} sno={sno} />
  if (/declaration|undertaking|affidavit|integrity|disclosure|local content|land-border|non-disclosure|indemnity|conflict|ex-employee|transgression|confirmation/i.test(t))
    return <Declaration ctx={ctx} item={item} sno={sno} />
  return <Outline ctx={ctx} item={item} sno={sno} />
}

/**
 * Every page of one pack item. `start` is the item's first page number in the
 * pack (or 1 for a stand-alone preview) and `total` the pack's page count.
 */
export function ItemPages({
  item,
  ctx,
  start,
  total,
  sno,
  mode,
  scale = 1,
}: {
  item: PackItem
  ctx: PackCtx
  start: number
  total: number
  sno: number
  mode: PageMode
  scale?: number
}) {
  const parts = drawnPages(item)
  const watermark = item.status === 'draft' ? 'DRAFT' : item.status === 'missing' ? 'PENDING' : undefined
  const skipped = item.pages - parts
  return (
    <>
      {Array.from({ length: parts }, (_, part) => (
        <Paper
          key={part}
          mode={mode}
          scale={scale}
          ctx={ctx}
          pageNo={start + part}
          total={total}
          watermark={watermark}
          cover={item.sys === 'cover'}
        >
          {body(item, ctx, sno, part, parts, mode)}
        </Paper>
      ))}
      {skipped > 0 && mode === 'screen' && (
        <div className="rounded-md border border-dashed border-line bg-fill-1 px-3 py-2 text-center text-[11px] text-fg-subtle" style={{ width: PAGE_W * scale }}>
          + {skipped} more page{skipped > 1 ? 's' : ''} from {item.repo?.file} · pages {start + 1}–{start + skipped}
        </div>
      )}
    </>
  )
}
